package http

import (
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"time"

	"fiscal-saas/services/core-api/internal/auth"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type RegisterRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
	FullName string `json:"full_name" binding:"required"`
}

type VerifyEmailRequest struct {
	Email string `json:"email" binding:"required"`
	Code  string `json:"code" binding:"required"`
}

type LoginRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type ResendCodeRequest struct {
	Email string `json:"email" binding:"required"`
}

func generateOTPCode() string {
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		// Never fall back to a predictable code.
		log.Fatalf("crypto/rand failure generating OTP: %v", err)
	}
	return fmt.Sprintf("%06d", n.Int64()+100000)
}

// normalizeEmail lower-cases and validates an address, rejecting anything
// that could inject SMTP headers (CR/LF) or carry a display name.
func normalizeEmail(raw string) (string, bool) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if len(email) > 254 || strings.ContainsAny(email, "\r\n<>\"") {
		return "", false
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || !strings.Contains(email[strings.LastIndex(email, "@"):], ".") {
		return "", false
	}
	return email, true
}

func (h *Handler) Register(c *gin.Context) {
	var req RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Todos los campos (email, password, full_name) son requeridos"))
		return
	}

	email, valid := normalizeEmail(req.Email)
	if !valid {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_EMAIL", "El formato del correo electrónico no es válido"))
		return
	}
	if !h.authLimiter.AllowEmail(c, email) {
		return
	}
	if n := len(strings.TrimSpace(req.FullName)); n == 0 || n > 120 {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_NAME", "El nombre completo es inválido"))
		return
	}

	// 1. Enforce strict password policy
	if err := auth.ValidatePassword(req.Password); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("WEAK_PASSWORD", err.Error()))
		return
	}

	// 2. Check if email already exists
	var existingID uuid.UUID
	var isActive bool
	err := h.store.Pool.QueryRow(c, `SELECT id, is_active FROM users WHERE email = $1`, email).Scan(&existingID, &isActive)
	if err == nil {
		if isActive {
			c.JSON(http.StatusConflict, apiErr("EMAIL_ALREADY_EXISTS", "Ya existe una cuenta activa con este correo electrónico. Por favor inicia sesión."))
			return
		}
		// If exists but not active (idempotent unverified registration): update credentials and issue fresh OTP
		hash, err := auth.HashPassword(req.Password)
		if err != nil {
			c.JSON(http.StatusInternalServerError, apiErr("SERVER_ERROR", "Error al procesar la contraseña"))
			return
		}

		_, err = h.store.Pool.Exec(c, `UPDATE users SET password_hash = $2, full_name = $3, updated_at = now() WHERE id = $1`,
			existingID, hash, strings.TrimSpace(req.FullName))
		if err != nil {
			log.Printf("[Register] update inactive user: %v", err)
			internalError(c, "DB_ERROR", err)
			return
		}

		code := generateOTPCode()
		expiresAt := time.Now().Add(15 * time.Minute)
		_, err = h.store.Pool.Exec(c, `
			INSERT INTO email_verifications (user_id, code, expires_at)
			VALUES ($1, $2, $3)
		`, existingID, code, expiresAt)
		if err != nil {
			log.Printf("[Register] insert verification for inactive user: %v", err)
			internalError(c, "DB_ERROR", err)
			return
		}

		sendErr := auth.SendVerificationEmail(email, code)

		res := gin.H{
			"status":  "pending_verification",
			"user_id": existingID,
			"email":   email,
			"message": "Código de verificación reenviado a tu correo electrónico.",
		}
		if os.Getenv("SMTP_HOST") == "" || os.Getenv("SMTP_USER") == "" || sendErr != nil {
			res["dev_otp_code"] = code
		}

		c.JSON(http.StatusOK, res)
		return
	} else if !errors.Is(err, pgx.ErrNoRows) {
		log.Printf("[Register] check user exists: %v", err)
		internalError(c, "DB_ERROR", err)
		return
	}

	// 3. Hash password with Argon2id
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("SERVER_ERROR", "Error al procesar la contraseña con Argon2id"))
		return
	}

	// 4. Create user with is_active = FALSE and role = 'owner'
	userID := uuid.New()
	_, err = h.store.Pool.Exec(c, `
		INSERT INTO users (id, email, password_hash, full_name, role, is_active)
		VALUES ($1, $2, $3, $4, 'owner', FALSE)
	`, userID, email, hash, strings.TrimSpace(req.FullName))
	if err != nil {
		log.Printf("[Register] insert user: %v", err)
		internalError(c, "DB_ERROR", err)
		return
	}

	// 5. Generate and store 6-digit numeric OTP code (expires in 15 mins)
	code := generateOTPCode()
	expiresAt := time.Now().Add(15 * time.Minute)
	_, err = h.store.Pool.Exec(c, `
		INSERT INTO email_verifications (user_id, code, expires_at)
		VALUES ($1, $2, $3)
	`, userID, code, expiresAt)
	if err != nil {
		log.Printf("[Register] insert verification: %v", err)
		internalError(c, "DB_ERROR", err)
		return
	}

	// 6. Send verification email via SMTP (or log in dev)
	sendErr := auth.SendVerificationEmail(email, code)

	res := gin.H{
		"status":  "pending_verification",
		"user_id": userID,
		"email":   email,
		"message": "Cuenta registrada. Hemos enviado un código de verificación de 6 dígitos a tu correo electrónico.",
	}
	if os.Getenv("SMTP_HOST") == "" || os.Getenv("SMTP_USER") == "" || sendErr != nil {
		res["dev_otp_code"] = code
	}

	c.JSON(http.StatusCreated, res)
}

func (h *Handler) VerifyEmail(c *gin.Context) {
	var req VerifyEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Email y código de verificación son requeridos"))
		return
	}

	email, valid := normalizeEmail(req.Email)
	code := strings.TrimSpace(req.Code)
	if !valid || len(code) != 6 {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_CODE", "El código ingresado es incorrecto"))
		return
	}
	// Per-email budget stops brute forcing the 6-digit OTP from many IPs.
	if !h.authLimiter.AllowEmail(c, email) {
		return
	}

	var userID uuid.UUID
	var fullName, role string
	var isActive bool
	err := h.store.Pool.QueryRow(c, `
		SELECT id, full_name, role, is_active FROM users WHERE email = $1
	`, email).Scan(&userID, &fullName, &role, &isActive)
	if err != nil {
		// Same answer as a wrong code: avoids account enumeration.
		c.JSON(http.StatusBadRequest, apiErr("INVALID_CODE", "El código ingresado es incorrecto"))
		return
	}

	// Find latest active verification code
	var verifID uuid.UUID
	var expiresAt time.Time
	var consumedAt *time.Time
	err = h.store.Pool.QueryRow(c, `
		SELECT id, expires_at, consumed_at 
		FROM email_verifications 
		WHERE user_id = $1 AND code = $2 
		ORDER BY created_at DESC LIMIT 1
	`, userID, code).Scan(&verifID, &expiresAt, &consumedAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_CODE", "El código ingresado es incorrecto"))
		return
	}

	if consumedAt != nil {
		c.JSON(http.StatusBadRequest, apiErr("CODE_ALREADY_USED", "Este código de verificación ya fue utilizado"))
		return
	}

	if time.Now().After(expiresAt) {
		c.JSON(http.StatusBadRequest, apiErr("CODE_EXPIRED", "El código de verificación ha expirado. Solicita uno nuevo."))
		return
	}

	// Mark consumed and activate user
	tx, err := h.store.Pool.Begin(c)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}
	defer tx.Rollback(c)

	_, err = tx.Exec(c, `UPDATE email_verifications SET consumed_at = now() WHERE id = $1`, verifID)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}

	_, err = tx.Exec(c, `UPDATE users SET is_active = TRUE, updated_at = now() WHERE id = $1`, userID)
	if err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}

	if err := tx.Commit(c); err != nil {
		internalError(c, "DB_ERROR", err)
		return
	}

	// Generate initial JWT
	token, err := auth.GenerateJWT(userID, email, role, fullName, auth.SessionTTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("AUTH_ERROR", "Error al generar sesión"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status": "verified",
		"token":  token,
		"user": gin.H{
			"id":        userID,
			"email":     email,
			"full_name": fullName,
			"role":      role,
			"is_active": true,
		},
	})
}

func (h *Handler) Login(c *gin.Context) {
	var req LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Email y contraseña requeridos"))
		return
	}

	email, valid := normalizeEmail(req.Email)
	password := req.Password
	if !valid || len(password) > 256 {
		c.JSON(http.StatusUnauthorized, apiErr("INVALID_CREDENTIALS", "Correo electrónico o contraseña incorrectos"))
		return
	}
	if !h.authLimiter.AllowEmail(c, email) {
		return
	}

	var userID uuid.UUID
	var passwordHash, fullName, role string
	var isActive bool
	err := h.store.Pool.QueryRow(c, `
		SELECT id, password_hash, full_name, role, is_active 
		FROM users 
		WHERE email = $1
	`, email).Scan(&userID, &passwordHash, &fullName, &role, &isActive)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Burn comparable CPU time so response latency does not reveal
			// whether the account exists.
			_, _ = auth.VerifyPassword(password, dummyHash)
			c.JSON(http.StatusUnauthorized, apiErr("INVALID_CREDENTIALS", "Correo electrónico o contraseña incorrectos"))
			return
		}
		internalError(c, "DB_ERROR", err)
		return
	}

	// Verify Argon2id password hash
	ok, err := auth.VerifyPassword(password, passwordHash)
	if err != nil || !ok {
		c.JSON(http.StatusUnauthorized, apiErr("INVALID_CREDENTIALS", "Correo electrónico o contraseña incorrectos"))
		return
	}

	// Enforce active status
	if !isActive {
		c.JSON(http.StatusForbidden, gin.H{
			"error": gin.H{
				"code":    "EMAIL_NOT_VERIFIED",
				"message": "Tu cuenta aún no ha sido activada. Por favor verifica tu correo electrónico con el código OTP de 6 dígitos.",
				"email":   email,
			},
		})
		return
	}

	// Generate JWT
	token, err := auth.GenerateJWT(userID, email, role, fullName, auth.SessionTTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("AUTH_ERROR", "Error al generar sesión"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status": "ok",
		"token":  token,
		"user": gin.H{
			"id":        userID,
			"email":     email,
			"full_name": fullName,
			"role":      role,
			"is_active": isActive,
		},
	})
}

func (h *Handler) ResendVerificationCode(c *gin.Context) {
	var req ResendCodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Email es requerido"))
		return
	}

	email, valid := normalizeEmail(req.Email)
	if !valid {
		c.JSON(http.StatusOK, gin.H{"status": "ok", "message": "Si el correo está registrado, se ha enviado un código de verificación."})
		return
	}
	if !h.authLimiter.AllowEmail(c, email) {
		return
	}

	var userID uuid.UUID
	var isActive bool
	err := h.store.Pool.QueryRow(c, `SELECT id, is_active FROM users WHERE email = $1`, email).Scan(&userID, &isActive)
	if err != nil {
		// Silent success to avoid user enumeration
		c.JSON(http.StatusOK, gin.H{"status": "ok", "message": "Si el correo está registrado, se ha enviado un código de verificación."})
		return
	}

	if isActive {
		c.JSON(http.StatusBadRequest, apiErr("ALREADY_ACTIVE", "Esta cuenta ya se encuentra verificada y activa"))
		return
	}

	code := generateOTPCode()
	expiresAt := time.Now().Add(15 * time.Minute)
	_, err = h.store.Pool.Exec(c, `
		INSERT INTO email_verifications (user_id, code, expires_at)
		VALUES ($1, $2, $3)
	`, userID, code, expiresAt)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", "Error al generar código"))
		return
	}

	sendErr := auth.SendVerificationEmail(email, code)

	res := gin.H{
		"status":  "ok",
		"message": "Código de verificación reenviado exitosamente.",
	}
	if os.Getenv("SMTP_HOST") == "" || os.Getenv("SMTP_USER") == "" || sendErr != nil {
		res["dev_otp_code"] = code
	}

	c.JSON(http.StatusOK, res)
}

func (h *Handler) GetMe(c *gin.Context) {
	userID := auth.UserID(c)

	var email, fullName, role string
	var isActive bool
	err := h.store.Pool.QueryRow(c, `
		SELECT email, full_name, role, is_active FROM users WHERE id = $1
	`, userID).Scan(&email, &fullName, &role, &isActive)
	if err != nil {
		c.JSON(http.StatusNotFound, apiErr("USER_NOT_FOUND", "Usuario no encontrado"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"user": gin.H{
			"id":        userID,
			"email":     email,
			"full_name": fullName,
			"role":      role,
			"is_active": isActive,
		},
	})
}

// dummyHash is a valid Argon2id hash used to equalize login timing for
// unknown accounts.
var dummyHash, _ = auth.HashPassword("timing-equalizer-not-a-real-password")
