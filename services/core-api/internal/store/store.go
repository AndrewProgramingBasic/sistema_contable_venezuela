package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

var TxInColumns = []string{
	"id", "tax_profile_id", "account_id", "statement_id", "line_no", "dedupe_key",
	"tx_date", "op_datetime", "reference", "mov_code", "description", "debit", "credit", "balance",
	"currency", "amount_ves", "detected_category", "category", "category_source",
	"category_confidence", "raw",
}

type Store struct {
	Pool *pgxpool.Pool
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	config.MaxConns = 25
	config.MinConns = 2
	config.MaxConnLifetime = 1 * time.Hour

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("create connection pool: %w", err)
	}

	if err := pool.Ping(ctx); err != nil {
		return nil, fmt.Errorf("ping database: %w", err)
	}

	return &Store{Pool: pool}, nil
}

func (s *Store) Close() {
	if s.Pool != nil {
		s.Pool.Close()
	}
}

// UserProfile ownership check
func (s *Store) UserOwnsProfile(ctx context.Context, userID, profileID uuid.UUID) bool {
	var exists bool
	err := s.Pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM tax_profiles WHERE id = $1 AND user_id = $2)`,
		profileID, userID).Scan(&exists)
	return err == nil && exists
}
