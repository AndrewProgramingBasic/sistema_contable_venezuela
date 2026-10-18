package auth

import (
	"context"
	"fmt"
	"log"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	AdminEmail    = "andradeandradeje@gmail.com"
	AdminPassword = "A29593219ann."
	AdminFullName = "Andrew Andrade"
	AdminRole     = "admin"
)

// SeedAdminUser ensures the superadmin account exists and has valid credentials and role.
func SeedAdminUser(ctx context.Context, pool *pgxpool.Pool) error {
	var count int
	err := pool.QueryRow(ctx, `SELECT count(*) FROM users WHERE email = $1`, AdminEmail).Scan(&count)
	if err != nil {
		return fmt.Errorf("failed to check admin user existence: %w", err)
	}

	hash, err := HashPassword(AdminPassword)
	if err != nil {
		return fmt.Errorf("failed to hash admin password: %w", err)
	}

	if count == 0 {
		_, err = pool.Exec(ctx, `
			INSERT INTO users (email, password_hash, full_name, role, is_active)
			VALUES ($1, $2, $3, $4, TRUE)
		`, AdminEmail, hash, AdminFullName, AdminRole)
		if err != nil {
			return fmt.Errorf("failed to insert admin user: %w", err)
		}
		log.Printf("[SEEDED] Superadmin user created: %s (%s)", AdminEmail, AdminRole)
	} else {
		// Update admin password hash and ensure is_active = TRUE and role = 'admin'
		_, err = pool.Exec(ctx, `
			UPDATE users 
			SET password_hash = $2, full_name = $3, role = $4, is_active = TRUE, updated_at = now()
			WHERE email = $1
		`, AdminEmail, hash, AdminFullName, AdminRole)
		if err != nil {
			return fmt.Errorf("failed to update admin user: %w", err)
		}
		log.Printf("[SEEDED] Superadmin user verified and updated: %s (%s)", AdminEmail, AdminRole)
	}

	return nil
}

