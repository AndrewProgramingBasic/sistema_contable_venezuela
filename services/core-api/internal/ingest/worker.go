package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"fiscal-saas/services/core-api/internal/ingest/pdfclient"
	"fiscal-saas/services/core-api/internal/store"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/shopspring/decimal"
)

const TypeParseStatement = "statement:parse"

type ParsePayload struct {
	StatementID uuid.UUID `json:"statement_id"`
}

type Worker struct {
	db     *pgxpool.Pool
	store  *store.Store
	pdf    *pdfclient.Client
	tmpDir string
}

func NewWorker(db *pgxpool.Pool, s *store.Store, pdf *pdfclient.Client, tmpDir string) *Worker {
	return &Worker{
		db:     db,
		store:  s,
		pdf:    pdf,
		tmpDir: tmpDir,
	}
}

func (w *Worker) HandleParseStatement(ctx context.Context, t *asynq.Task) error {
	var p ParsePayload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return fmt.Errorf("payload unmarshal: %w", asynq.SkipRetry)
	}

	st, err := w.store.StartParsing(ctx, p.StatementID)
	if err != nil {
		return fmt.Errorf("start parsing statement: %w", err)
	}

	res, perr := w.pdf.ParseFilePath(ctx, st.StorageKey, st.ID.String())
	if perr != nil {
		var we *pdfclient.WorkerError
		if errors.As(perr, &we) && !we.Retryable {
			_ = w.store.MarkStatementFailed(ctx, st.ID, we.Code, we.Message)
			return fmt.Errorf("%s: %w", we.Code, asynq.SkipRetry)
		}
		return perr // asynq retries with backoff
	}

	if err := w.Persist(ctx, st, res); err != nil {
		return fmt.Errorf("persist parsed statement: %w", err)
	}

	return nil
}

// Persist runs within a single atomic PostgreSQL transaction.
func (w *Worker) Persist(ctx context.Context, st store.Statement, r pdfclient.Result) error {
	return pgx.BeginTxFunc(ctx, w.db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// 1. Resolve or provision account
		accID, err := store.ResolveAccount(ctx, tx, st.TaxProfileID, r.Bank.Code, store.AccountDTO{
			NumberMasked: r.Account.NumberMasked,
			NumberSHA256: r.Account.NumberSHA256,
			HolderName:   r.Account.HolderName,
			Currency:     r.Account.Currency,
		})
		if err != nil {
			return fmt.Errorf("resolve account: %w", err)
		}

		// 2. Insert transactions using temporary table COPY + ON CONFLICT DO NOTHING
		if _, err := tx.Exec(ctx, `CREATE TEMP TABLE tx_in (LIKE transactions INCLUDING DEFAULTS) ON COMMIT DROP`); err != nil {
			return fmt.Errorf("create temp table tx_in: %w", err)
		}

		rows := make([][]any, 0, len(r.Transactions))
		for _, t := range r.Transactions {
			deb, _ := decimal.NewFromString(t.Debit)
			cre, _ := decimal.NewFromString(t.Credit)
			amountVES := cre.Sub(deb)

			var balVal *decimal.Decimal
			if t.Balance != nil && *t.Balance != "" {
				b, _ := decimal.NewFromString(*t.Balance)
				balVal = &b
			}

			var opTime *time.Time
			if t.OpDatetime != nil && *t.OpDatetime != "" {
				parsedTime, err := time.Parse("2006-01-02T15:04:05", *t.OpDatetime)
				if err == nil {
					opTime = &parsedTime
				}
			}

			txDate, _ := time.Parse("2006-01-02", t.Date)
			category := t.DetectedCategory
			if category == "" {
				category = "sin_clasificar"
			}

			rawJSON, _ := json.Marshal(t)

			rows = append(rows, []any{
				uuid.New(), st.TaxProfileID, accID, st.ID, t.LineNo, t.DedupeKey,
				txDate, opTime, t.Reference, t.MovCode, t.Description, deb, cre, balVal,
				r.Account.Currency, amountVES, category, category, "parser",
				t.CategoryConfidence, rawJSON,
			})
		}

		if len(rows) > 0 {
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"tx_in"}, store.TxInColumns, pgx.CopyFromRows(rows)); err != nil {
				return fmt.Errorf("copy into tx_in: %w", err)
			}

			if _, err := tx.Exec(ctx, `
				INSERT INTO transactions SELECT * FROM tx_in
				ON CONFLICT (account_id, dedupe_key) DO NOTHING`); err != nil {
				return fmt.Errorf("insert from tx_in into transactions: %w", err)
			}
		}

		// 3. Update statement status and metrics
		status := "parsed"
		if !r.Validation.BalanceCheckPassed || len(r.Validation.ChainBreaks) > 0 || r.Validation.RowsRejected > 0 {
			status = "partial"
		}

		openBal, _ := decimal.NewFromString(r.Balances.Opening)
		closeBal, _ := decimal.NewFromString(r.Balances.Closing)
		var hDeb, hCre *decimal.Decimal
		if r.HeaderTotals.Debits != "" {
			d, _ := decimal.NewFromString(r.HeaderTotals.Debits)
			hDeb = &d
		}
		if r.HeaderTotals.Credits != "" {
			c, _ := decimal.NewFromString(r.HeaderTotals.Credits)
			hCre = &c
		}

		pStart, _ := time.Parse("2006-01-02", r.Period.Start)
		pEnd, _ := time.Parse("2006-01-02", r.Period.End)

		valJSON, _ := json.Marshal(r.Validation)

		_, err = tx.Exec(ctx, `
			UPDATE bank_statements SET account_id=$2, bank_code=$3, period_start=$4, period_end=$5,
			       currency=$6, opening_balance=$7, closing_balance=$8, header_debits=$9, header_credits=$10,
			       header_tx_count=$11, validation=$12, parser_name=$13, parser_version=$14,
			       page_count=$15, status=$16::statement_status, parsed_at=now()
			 WHERE id=$1`,
			st.ID, accID, r.Bank.Code, pStart, pEnd, r.Account.Currency,
			openBal, closeBal, hDeb, hCre,
			r.HeaderTotals.TxCount, valJSON, r.Parser.Name, r.Parser.Version, r.PageCount, status)
		if err != nil {
			return fmt.Errorf("update bank_statements: %w", err)
		}

		return nil
	})
}

