package auth

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidatePassword(t *testing.T) {
	tests := []struct {
		name    string
		pw      string
		wantErr error
	}{
		{"Valid admin password", "A29593219ann.", nil},
		{"Valid complex password", "Fiscal2026!", nil},
		{"Too short", "Ab1!", ErrPasswordTooShort},
		{"No uppercase", "password123!", ErrPasswordNoUpper},
		{"No lowercase", "PASSWORD123!", ErrPasswordNoLower},
		{"No digit", "PasswordSpecial!", ErrPasswordNoDigit},
		{"No special", "Password123", ErrPasswordNoSpecial},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidatePassword(tt.pw)
			if tt.wantErr != nil {
				assert.ErrorIs(t, err, tt.wantErr)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

func TestArgon2idHashAndVerify(t *testing.T) {
	pw := "A29593219ann."

	hash, err := HashPassword(pw)
	require.NoError(t, err)
	assert.Contains(t, hash, "$argon2id$v=19$")

	// Verify valid password
	ok, err := VerifyPassword(pw, hash)
	require.NoError(t, err)
	assert.True(t, ok)

	// Verify wrong password
	ok, err = VerifyPassword("WrongPassword1!", hash)
	require.NoError(t, err)
	assert.False(t, ok)
}

func TestJWTGenerationAndValidation(t *testing.T) {
	secret := "test-jwt-secret-key-at-least-32-chars-long"
	userID := uuid.New()
	email := "andradeandradeje@gmail.com"
	role := "admin"
	fullName := "Andrew Andrade"

	token, err := GenerateJWT(secret, userID, email, role, fullName, 1*time.Hour)
	require.NoError(t, err)
	assert.NotEmpty(t, token)

	claims, err := ValidateJWT(secret, token)
	require.NoError(t, err)
	assert.Equal(t, userID, claims.UserID)
	assert.Equal(t, email, claims.Email)
	assert.Equal(t, role, claims.Role)
	assert.Equal(t, fullName, claims.FullName)

	// Invalid secret
	_, err = ValidateJWT("wrong-secret-key", token)
	assert.Error(t, err)
}

