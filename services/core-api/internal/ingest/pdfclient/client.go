package pdfclient

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

type WorkerError struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

func (e *WorkerError) Error() string {
	return fmt.Sprintf("pdf-worker error [%s]: %s (retryable=%v)", e.Code, e.Message, e.Retryable)
}

type BankInfo struct {
	Code            string  `json:"code"`
	Name            string  `json:"name"`
	DetectionMethod string  `json:"detection_method"`
	Confidence      float64 `json:"confidence"`
}

type AccountInfo struct {
	NumberMasked string  `json:"number_masked"`
	NumberSHA256 *string `json:"number_sha256"`
	HolderName   string  `json:"holder_name"`
	HolderID     *string `json:"holder_id"`
	Currency     string  `json:"currency"`
}

type PeriodInfo struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

type BalancesInfo struct {
	Opening string `json:"opening"`
	Closing string `json:"closing"`
}

type HeaderTotals struct {
	Debits  string `json:"debits"`
	Credits string `json:"credits"`
	TxCount int    `json:"tx_count"`
}

type TransactionItem struct {
	LineNo             int     `json:"line_no"`
	Date               string  `json:"date"`
	OpDatetime         *string `json:"op_datetime"`
	Reference          string  `json:"reference"`
	MovCode            string  `json:"mov_code"`
	Description        string  `json:"description"`
	Debit              string  `json:"debit"`
	Credit             string  `json:"credit"`
	Balance            *string `json:"balance"`
	DetectedCategory   string  `json:"detected_category"`
	CategoryConfidence float64 `json:"category_confidence"`
	Page               int     `json:"page"`
	DedupeKey          string  `json:"dedupe_key"`
	Raw                any     `json:"raw"`
}

type ChainBreak struct {
	LineNo          int    `json:"line_no"`
	Date            string `json:"date"`
	PrintedBalance  string `json:"printed_balance"`
	ExpectedBalance string `json:"expected_balance"`
	Gap             string `json:"gap"`
}

type ValidationInfo struct {
	BalanceCheckPassed bool         `json:"balance_check_passed"`
	HeaderTotalsMatch  bool         `json:"header_totals_match"`
	RowsExtracted      int          `json:"rows_extracted"`
	RowsRejected       int          `json:"rows_rejected"`
	ChainBreaks        []ChainBreak `json:"chain_breaks"`
	Warnings           []string     `json:"warnings"`
}

type ParserInfo struct {
	Name       string `json:"name"`
	Version    string `json:"version"`
	DurationMs int    `json:"duration_ms"`
}

type Result struct {
	ContractVersion string            `json:"contract_version"`
	JobID           string            `json:"job_id"`
	Status          string            `json:"status"`
	PageCount       int               `json:"page_count"`
	Bank            BankInfo          `json:"bank"`
	Account         AccountInfo       `json:"account"`
	Period          PeriodInfo        `json:"period"`
	Balances        BalancesInfo      `json:"balances"`
	HeaderTotals    HeaderTotals      `json:"header_totals"`
	Transactions    []TransactionItem `json:"transactions"`
	Validation      ValidationInfo    `json:"validation"`
	Parser          ParserInfo        `json:"parser"`
}

type Client struct {
	baseURL       string
	internalToken string
	httpClient    *http.Client
}

func New(baseURL, internalToken string) *Client {
	return &Client{
		baseURL:       baseURL,
		internalToken: internalToken,
		httpClient:    &http.Client{Timeout: 90 * time.Second},
	}
}

func (c *Client) ParseFilePath(ctx context.Context, filePath string, statementID string) (Result, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return Result{}, fmt.Errorf("open statement file: %w", err)
	}
	defer file.Close()
	return c.ParseReader(ctx, file, filepath.Base(filePath), statementID)
}

func (c *Client) ParseReader(ctx context.Context, r io.Reader, filename string, statementID string) (Result, error) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)

	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return Result{}, err
	}
	if _, err := io.Copy(part, r); err != nil {
		return Result{}, err
	}

	metadataJSON := fmt.Sprintf(`{"statement_id": "%s"}`, statementID)
	if err := writer.WriteField("metadata", metadataJSON); err != nil {
		return Result{}, err
	}
	if err := writer.Close(); err != nil {
		return Result{}, err
	}

	url := fmt.Sprintf("%s/api/v1/parse-statement", c.baseURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, body)
	if err != nil {
		return Result{}, err
	}

	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("X-Internal-Token", c.internalToken)
	req.Header.Set("X-Request-ID", statementID)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return Result{}, fmt.Errorf("do parse request: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return Result{}, fmt.Errorf("read response body: %w", err)
	}

	if resp.StatusCode >= 400 {
		var errResp struct {
			Error WorkerError `json:"error"`
		}
		if jsonErr := json.Unmarshal(respBody, &errResp); jsonErr == nil && errResp.Error.Code != "" {
			return Result{}, &errResp.Error
		}
		return Result{}, fmt.Errorf("worker responded with status %d: %s", resp.StatusCode, string(respBody))
	}

	var res Result
	if err := json.Unmarshal(respBody, &res); err != nil {
		return Result{}, fmt.Errorf("unmarshal worker response: %w", err)
	}

	return res, nil
}

