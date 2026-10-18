package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
)

type Statement struct {
	ID               uuid.UUID        `json:"id"`
	TaxProfileID     uuid.UUID        `json:"tax_profile_id"`
	AccountID        *uuid.UUID       `json:"account_id"`
	BankCode         *string          `json:"bank_code"`
	FileSHA256       string           `json:"file_sha256"`
	StorageKey       string           `json:"storage_key"`
	OriginalFilename string           `json:"original_filename"`
	PageCount        *int             `json:"page_count"`
	PeriodStart      *time.Time       `json:"period_start"`
	PeriodEnd        *time.Time       `json:"period_end"`
	Currency         *string          `json:"currency"`
	OpeningBalance   *decimal.Decimal `json:"opening_balance"`
	ClosingBalance   *decimal.Decimal `json:"closing_balance"`
	HeaderDebits     *decimal.Decimal `json:"header_debits"`
	HeaderCredits    *decimal.Decimal `json:"header_credits"`
	HeaderTxCount    *int             `json:"header_tx_count"`
	Status           string           `json:"status"`
	Validation       any              `json:"validation"`
	ParserName       *string          `json:"parser_name"`
	ParserVersion    *string          `json:"parser_version"`
	ErrorCode        *string          `json:"error_code"`
	ErrorDetail      *string          `json:"error_detail"`
	Attempts         int              `json:"attempts"`
	UploadedBy       uuid.UUID        `json:"uploaded_by"`
	CreatedAt        time.Time        `json:"created_at"`
	ParsedAt         *time.Time       `json:"parsed_at"`
}

type NewStatement struct {
	TaxProfileID     uuid.UUID
	FileSHA256       string
	OriginalFilename string
	UploadedBy       uuid.UUID
}

// InsertStatementIfAbsent inserts statement record if file_sha256 does not already exist for the profile.
func (s *Store) InsertStatementIfAbsent(ctx context.Context, st NewStatement) (Statement, bool, error) {
	var out Statement
	row := s.Pool.QueryRow(ctx, `
		INSERT INTO bank_statements (tax_profile_id, file_sha256, storage_key, original_filename, uploaded_by)
		VALUES ($1, $2, '', $3, $4)
		ON CONFLICT (tax_profile_id, file_sha256) DO NOTHING
		RETURNING id, status, tax_profile_id, file_sha256, original_filename, uploaded_by`,
		st.TaxProfileID, st.FileSHA256, st.OriginalFilename, st.UploadedBy)

	err := row.Scan(&out.ID, &out.Status, &out.TaxProfileID, &out.FileSHA256, &out.OriginalFilename, &out.UploadedBy)
	if err == nil {
		return out, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return out, false, fmt.Errorf("insert statement: %w", err)
	}

	// Already exists
	err = s.Pool.QueryRow(ctx, `
		SELECT id, status, tax_profile_id, file_sha256, original_filename, uploaded_by, storage_key
		FROM bank_statements
		WHERE tax_profile_id = $1 AND file_sha256 = $2`,
		st.TaxProfileID, st.FileSHA256).
		Scan(&out.ID, &out.Status, &out.TaxProfileID, &out.FileSHA256, &out.OriginalFilename, &out.UploadedBy, &out.StorageKey)
	if err != nil {
		return out, false, fmt.Errorf("select existing statement: %w", err)
	}
	return out, false, nil
}

func (s *Store) SetStatementStatus(ctx context.Context, statementID uuid.UUID, status, storageKey string) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE bank_statements
		SET status = $2::statement_status, storage_key = CASE WHEN $3 <> '' THEN $3 ELSE storage_key END
		WHERE id = $1`,
		statementID, status, storageKey)
	return err
}

func (s *Store) StartParsing(ctx context.Context, statementID uuid.UUID) (Statement, error) {
	var st Statement
	err := s.Pool.QueryRow(ctx, `
		UPDATE bank_statements
		SET status = 'parsing', attempts = attempts + 1
		WHERE id = $1
		RETURNING id, tax_profile_id, file_sha256, storage_key, original_filename, status, attempts, uploaded_by`,
		statementID).
		Scan(&st.ID, &st.TaxProfileID, &st.FileSHA256, &st.StorageKey, &st.OriginalFilename, &st.Status, &st.Attempts, &st.UploadedBy)
	return st, err
}

func (s *Store) MarkStatementFailed(ctx context.Context, statementID uuid.UUID, code, detail string) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE bank_statements
		SET status = 'failed', error_code = $2, error_detail = $3
		WHERE id = $1`,
		statementID, code, detail)
	return err
}

func (s *Store) GetStatement(ctx context.Context, id uuid.UUID) (Statement, error) {
	var st Statement
	err := s.Pool.QueryRow(ctx, `
		SELECT id, tax_profile_id, account_id, bank_code, file_sha256, storage_key, original_filename,
		       page_count, period_start, period_end, currency, opening_balance, closing_balance,
		       header_debits, header_credits, header_tx_count, status, validation, parser_name,
		       parser_version, error_code, error_detail, attempts, uploaded_by, created_at, parsed_at
		FROM bank_statements
		WHERE id = $1`, id).
		Scan(&st.ID, &st.TaxProfileID, &st.AccountID, &st.BankCode, &st.FileSHA256, &st.StorageKey,
			&st.OriginalFilename, &st.PageCount, &st.PeriodStart, &st.PeriodEnd, &st.Currency,
			&st.OpeningBalance, &st.ClosingBalance, &st.HeaderDebits, &st.HeaderCredits,
			&st.HeaderTxCount, &st.Status, &st.Validation, &st.ParserName, &st.ParserVersion,
			&st.ErrorCode, &st.ErrorDetail, &st.Attempts, &st.UploadedBy, &st.CreatedAt, &st.ParsedAt)
	return st, err
}
