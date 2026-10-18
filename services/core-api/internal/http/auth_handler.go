package http

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"net/http"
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
		return "123456"
	}
	return fmt.Sprintf("%06d", n.Int64()+100000)
}

func (h *Handler) Register(c *gin.Context) {
	var req RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Todos los campos (email, password, full_name) son requeridos"))
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") || !strings.Contains(email, ".") {
		c.JSON(http.StatusBadRequest, apiErr("INVALID_EMAIL", "El formato del correo electrónico no es válido"))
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
			c.JSON(http.StatusConflict, apiErr("EMAIL_ALREADY_EXISTS", "Ya existe una cuenta activa con este correo electrónico"))
			return
		}
		// If exists but not active, resend verification code and update password
		hash, err := auth.HashPassword(req.Password)
		if err != nil {
			c.JSON(http.StatusInternalServerError, apiErr("SERVER_ERROR", "Error al procesar la contraseña"))
			return
		}

		_, _ = h.store.Pool.Exec(c, `UPDATE users SET password_hash = $2, full_name = $3, updated_at = now() WHERE id = $1`,
			existingID, hash, strings.TrimSpace(req.FullName))

		code := generateOTPCode()
		expiresAt := time.Now().Add(15 * time.Minute)
		_, err = h.store.Pool.Exec(c, `
			INSERT INTO email_verifications (user_id, code, expires_at)
			VALUES ($1, $2, $3)
		`, existingID, code, expiresAt)
		if err != nil {
			c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", "Error al registrar el código de verificación"))
			return
		}

		_ = auth.SendVerificationEmail(email, code)

		c.JSON(http.StatusOK, gin.H{
			"status":   "pending_verification",
			"user_id":  existingID,
			"email":    email,
			"message":  "Código de verificación reenviado a tu correo electrónico.",
		})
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
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", fmt.Sprintf("Error al crear usuario: %v", err)))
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
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", "Error al registrar código de verificación"))
		return
	}

	// 6. Send verification email via SMTP (or log in dev)
	_ = auth.SendVerificationEmail(email, code)

	c.JSON(http.StatusCreated, gin.H{
		"status":   "pending_verification",
		"user_id":  userID,
		"email":    email,
		"message":  "Cuenta registrada. Hemos enviado un código de verificación de 6 dígitos a tu correo electrónico.",
	})
}

func (h *Handler) VerifyEmail(c *gin.Context) {
	var req VerifyEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "Email y código de verificación son requeridos"))
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	code := strings.TrimSpace(req.Code)

	var userID uuid.UUID
	var fullName, role string
	var isActive bool
	err := h.store.Pool.QueryRow(c, `
		SELECT id, full_name, role, is_active FROM users WHERE email = $1
	`, email).Scan(&userID, &fullName, &role, &isActive)
	if err != nil {
		c.JSON(http.StatusNotFound, apiErr("USER_NOT_FOUND", "No se encontró ningún usuario con ese correo"))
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
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", err.Error()))
		return
	}
	defer tx.Rollback(c)

	_, err = tx.Exec(c, `UPDATE email_verifications SET consumed_at = now() WHERE id = $1`, verifID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", err.Error()))
		return
	}

	_, err = tx.Exec(c, `UPDATE users SET is_active = TRUE, updated_at = now() WHERE id = $1`, userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", err.Error()))
		return
	}

	if err := tx.Commit(c); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", err.Error()))
		return
	}

	// Generate initial JWT
	jwtSecret := h.internalToken // fallback or JWT_SECRET
	token, err := auth.GenerateJWT(jwtSecret, userID, email, role, fullName, 7*24*time.Hour)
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

	email := strings.ToLower(strings.TrimSpace(req.Email))
	password := req.Password

	var userID uuid.UUID
	var passwordHash, fullName, role string
	var isActive bool
	err := h.store.Pool.QueryRow(c, `
		SELECT id, password_hash, full_name, role, is_active 
		FROM users 
		WHERE email = $1
	`, email).Scan(&userID, &passwordHash, &fullName, &role, &isActive)
	if err != nil {
		if errorsIs(err, pgx.ErrNoRows) {
			c.JSON(http.StatusUnauthorized, apiErr("INVALID_CREDENTIALS", "Correo electrónico o contraseña incorrectos"))
			return
		}
		c.JSON(http.StatusInternalServerError, apiErr("DB_ERROR", err.Error()))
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
	jwtSecret := h.internalToken
	token, err := auth.GenerateJWT(jwtSecret, userID, email, role, fullName, 7*24*time.Hour)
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

	email := strings.ToLower(strings.TrimSpace(req.Email))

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

	_ = auth.SendVerificationEmail(email, code)

	c.JSON(http.StatusOK, gin.H{
		"status":  "ok",
		"message": "Código de verificación reenviado exitosamente.",
	})
}

func (h *Handler) GetMe(c *gin.Context) {
	authHeader := c.GetHeader("Authorization")
	if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
		c.JSON(http.StatusUnauthorized, apiErr("UNAUTHORIZED", "Missing Bearer token"))
		return
	}

	tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
	claims, err := auth.ValidateJWT(h.internalToken, tokenStr)
	if err != nil {
		c.JSON(http.StatusUnauthorized, apiErr("UNAUTHORIZED", err.Error()))
		return
	}

	var fullName, role string
	var isActive bool
	err = h.store.Pool.QueryRow(c, `
		SELECT full_name, role, is_active FROM users WHERE id = $1
	`, claims.UserID).Scan(&fullName, &role, &isActive)
	if err != nil {
		c.JSON(http.StatusNotFound, apiErr("USER_NOT_FOUND", "Usuario no encontrado"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"user": gin.H{
			"id":        claims.UserID,
			"email":     claims.Email,
			"full_name": fullName,
			"role":      role,
			"is_active": isActive,
		},
	})
}

func errorsIs(err, target error) bool {
	return err == target
}

