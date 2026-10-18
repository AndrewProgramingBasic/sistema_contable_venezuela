package auth

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// SeedAdminUser ensures the superadmin account exists. Credentials come only
// from ADMIN_EMAIL / ADMIN_PASSWORD (never hard-coded in source). When they
// are absent seeding is skipped and any existing admin row is left untouched.
func SeedAdminUser(ctx context.Context, pool *pgxpool.Pool) error {
	email := strings.ToLower(strings.TrimSpace(os.Getenv("ADMIN_EMAIL")))
	password := os.Getenv("ADMIN_PASSWORD")
	fullName := strings.TrimSpace(os.Getenv("ADMIN_FULL_NAME"))
	if fullName == "" {
		fullName = "Administrador"
	}
	if email == "" || password == "" {
		log.Printf("[SEED] ADMIN_EMAIL/ADMIN_PASSWORD not set: skipping superadmin seeding")
		return nil
	}
	if err := ValidatePassword(password); err != nil {
		return fmt.Errorf("ADMIN_PASSWORD does not satisfy the password policy: %w", err)
	}

	hash, err := HashPassword(password)
	if err != nil {
		return fmt.Errorf("failed to hash admin password: %w", err)
	}

	_, err = pool.Exec(ctx, `
		INSERT INTO users (email, password_hash, full_name, role, is_active)
		VALUES ($1, $2, $3, $4, TRUE)
		ON CONFLICT (email) DO UPDATE
		SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name,
		    role = EXCLUDED.role, is_active = TRUE, updated_at = now()
	`, email, hash, fullName, RoleAdmin)
	if err != nil {
		return fmt.Errorf("failed to upsert admin user: %w", err)
	}
	log.Printf("[SEEDED] Superadmin user ensured: %s", email)
	return nil
}
