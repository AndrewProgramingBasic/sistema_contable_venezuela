package auth

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestJWT_RoundTrip(t *testing.T) {
	uid := uuid.New()
	tok, err := GenerateJWT(uid, "a@b.co", "owner", "Ana", time.Minute)
	require.NoError(t, err)

	cl, err := ValidateJWT(tok)
	require.NoError(t, err)
	assert.Equal(t, uid, cl.UserID)
	assert.Equal(t, "owner", cl.Role)
}

func TestJWT_RejectsAlgNone(t *testing.T) {
	claims := Claims{
		UserID: uuid.New(),
		Role:   RoleAdmin,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    jwtIssuer,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}
	tok, err := jwt.NewWithClaims(jwt.SigningMethodNone, claims).SignedString(jwt.UnsafeAllowNoneSignatureType)
	require.NoError(t, err)

	_, err = ValidateJWT(tok)
	assert.ErrorIs(t, err, ErrInvalidToken)
}

func TestJWT_RejectsOtherHMACAlgorithms(t *testing.T) {
	claims := Claims{
		UserID: uuid.New(),
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    jwtIssuer,
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS512, claims).SignedString(Secret())
	require.NoError(t, err)

	_, err = ValidateJWT(tok)
	assert.ErrorIs(t, err, ErrInvalidToken)
}

func TestJWT_RejectsExpiredAndTampered(t *testing.T) {
	tok, err := GenerateJWT(uuid.New(), "a@b.co", "owner", "Ana", -time.Minute)
	require.NoError(t, err)
	_, err = ValidateJWT(tok)
	assert.ErrorIs(t, err, ErrInvalidToken, "expired token must be rejected")

	good, err := GenerateJWT(uuid.New(), "a@b.co", "owner", "Ana", time.Hour)
	require.NoError(t, err)
	parts := strings.Split(good, ".")
	// Privilege escalation attempt: swap the payload for one claiming admin.
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"user_id":"` + uuid.NewString() + `","role":"admin","iss":"fiscal-saas","exp":9999999999}`))
	_, err = ValidateJWT(parts[0] + "." + payload + "." + parts[2])
	assert.ErrorIs(t, err, ErrInvalidToken, "tampered payload must be rejected")
}

func TestJWT_RequiresExpiration(t *testing.T) {
	claims := Claims{UserID: uuid.New(), RegisteredClaims: jwt.RegisteredClaims{Issuer: jwtIssuer}}
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(Secret())
	require.NoError(t, err)
	_, err = ValidateJWT(tok)
	assert.ErrorIs(t, err, ErrInvalidToken)
}
