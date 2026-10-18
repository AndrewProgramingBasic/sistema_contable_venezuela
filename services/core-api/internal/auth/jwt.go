package auth

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"os"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

var (
	ErrInvalidToken = errors.New("token de autenticación inválido o expirado")
)

const (
	jwtIssuer = "fiscal-saas"
	// SessionTTL is the lifetime of an access token. Kept short so a leaked
	// token has a bounded blast radius; the user simply logs in again.
	SessionTTL = 8 * time.Hour
	// minSecretLen is the minimum accepted HMAC key length (bytes).
	minSecretLen = 32
)

var (
	secretOnce sync.Once
	secretVal  []byte
)

// Secret returns the HMAC signing key from JWT_SECRET. When it is missing or
// too short a random per-process key is generated instead of falling back to a
// hard-coded constant (tokens then only live until the next restart).
func Secret() []byte {
	secretOnce.Do(func() {
		s := os.Getenv("JWT_SECRET")
		if len(s) >= minSecretLen {
			secretVal = []byte(s)
			return
		}
		buf := make([]byte, 48)
		if _, err := rand.Read(buf); err != nil {
			log.Fatalf("auth: cannot generate random JWT secret: %v", err)
		}
		secretVal = []byte(hex.EncodeToString(buf))
		log.Printf("[SECURITY] JWT_SECRET missing or shorter than %d chars: using an ephemeral random key (sessions reset on restart)", minSecretLen)
	})
	return secretVal
}

type Claims struct {
	UserID   uuid.UUID `json:"user_id"`
	Email    string    `json:"email"`
	Role     string    `json:"role"`
	FullName string    `json:"full_name"`
	jwt.RegisteredClaims
}

// GenerateJWT creates an HS256-signed JWT containing user_id, email, and role.
func GenerateJWT(userID uuid.UUID, email, role, fullName string, duration time.Duration) (string, error) {
	now := time.Now()
	claims := Claims{
		UserID:   userID,
		Email:    email,
		Role:     role,
		FullName: fullName,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID.String(),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(duration)),
			Issuer:    jwtIssuer,
			ID:        uuid.NewString(),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(Secret())
	if err != nil {
		return "", fmt.Errorf("failed to sign JWT: %w", err)
	}

	return signed, nil
}

// ValidateJWT verifies the token signature and returns the user claims.
// Only HS256 is accepted (rejects alg=none and algorithm-confusion attacks),
// and exp/iss are mandatory.
func ValidateJWT(tokenStr string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenStr, &Claims{}, func(token *jwt.Token) (interface{}, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return Secret(), nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(jwtIssuer),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second), // tolerate small clock skew between hosts/containers
	)

	if err != nil || !token.Valid {
		return nil, ErrInvalidToken
	}

	claims, ok := token.Claims.(*Claims)
	if !ok || claims.UserID == uuid.Nil {
		return nil, ErrInvalidToken
	}

	return claims, nil
}
