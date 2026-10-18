package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type AccountDTO struct {
	NumberMasked string
	NumberSHA256 *string
	HolderName   string
	Currency     string
}

// ResolveAccount resolves or auto-provisions a financial_account for the given tax profile.
func ResolveAccount(ctx context.Context, tx pgx.Tx, profileID uuid.UUID, bankCode string, acc AccountDTO) (uuid.UUID, error) {
	var accID uuid.UUID
	last4 := ""
	if len(acc.NumberMasked) >= 4 {
		last4 = acc.NumberMasked[len(acc.NumberMasked)-4:]
	}

	// 1. By account_hash if available
	if acc.NumberSHA256 != nil && *acc.NumberSHA256 != "" {
		err := tx.QueryRow(ctx, `
			SELECT id FROM financial_accounts
			WHERE tax_profile_id = $1 AND account_hash = $2`,
			profileID, *acc.NumberSHA256).Scan(&accID)
		if err == nil {
			return accID, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, fmt.Errorf("query account by hash: %w", err)
		}
	}

	// 2. By bank_code and last 4
	if bankCode != "" && last4 != "" {
		err := tx.QueryRow(ctx, `
			SELECT id FROM financial_accounts
			WHERE tax_profile_id = $1 AND bank_code = $2 AND account_last4 = $3`,
			profileID, bankCode, last4).Scan(&accID)
		if err == nil {
			return accID, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, fmt.Errorf("query account by bank and last4: %w", err)
		}
	}

	// 3. Auto-provision account if absent
	displayName := fmt.Sprintf("%s ****%s", bankCode, last4)
	if strings.TrimSpace(displayName) == "****" {
		displayName = acc.NumberMasked
	}
	currency := acc.Currency
	if currency == "" {
		currency = "VES"
	}

	var accHash *string = acc.NumberSHA256
	err := tx.QueryRow(ctx, `
		INSERT INTO financial_accounts (tax_profile_id, account_type, display_name, bank_code, account_last4, account_hash, currency)
		VALUES ($1, 'bank_ve', $2, $3, $4, $5, $6)
		ON CONFLICT (tax_profile_id, account_hash) DO UPDATE SET is_active = TRUE
		RETURNING id`,
		profileID, displayName, bankCode, last4, accHash, currency).Scan(&accID)
	if err != nil {
		return uuid.Nil, fmt.Errorf("auto-provision financial_account: %w", err)
	}

	return accID, nil
}

