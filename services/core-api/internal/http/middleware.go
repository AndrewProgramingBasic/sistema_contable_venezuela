package http

import (
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"fiscal-saas/services/core-api/internal/auth"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// maxRequestBody caps every request body (uploads included) before handlers run.
const maxRequestBody = 25 << 20 // 25 MB

// RequireAuth validates the Bearer JWT and stores the principal on the context.
// Any failure yields the same generic 401 so token internals never leak.
func RequireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		header := c.GetHeader("Authorization")
		if !strings.HasPrefix(header, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, apiErr("UNAUTHORIZED", "Sesión requerida"))
			return
		}
		claims, err := auth.ValidateJWT(strings.TrimSpace(strings.TrimPrefix(header, "Bearer ")))
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, apiErr("UNAUTHORIZED", "Sesión inválida o expirada"))
			return
		}
		auth.SetPrincipal(c, claims)
		c.Next()
	}
}

// SecurityHeaders adds defensive headers to every API response.
func SecurityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		c.Next()
	}
}

// LimitBody rejects oversized request bodies.
func LimitBody(limit int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.ContentLength > limit {
			c.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, apiErr("PAYLOAD_TOO_LARGE", "La solicitud excede el tamaño máximo permitido"))
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	}
}

// CORS only reflects origins listed in CORS_ALLOWED_ORIGINS (comma separated).
// The web app talks to the API through the Next.js same-origin proxy, so by
// default no cross-origin access is granted.
func CORS() gin.HandlerFunc {
	allowed := map[string]bool{}
	for _, o := range strings.Split(os.Getenv("CORS_ALLOWED_ORIGINS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			allowed[o] = true
		}
	}
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" && allowed[origin] {
			h := c.Writer.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Vary", "Origin")
			h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept, X-Requested-With")
			h.Set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
			h.Set("Access-Control-Max-Age", "600")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// RateLimiter is an in-memory fixed-window limiter keyed by arbitrary strings
// (client IP, normalized email, ...). Suitable for a single core-api replica.
type RateLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	hits   map[string]*rlEntry
}

type rlEntry struct {
	count int
	reset time.Time
}

func NewRateLimiter(limit int, window time.Duration) *RateLimiter {
	rl := &RateLimiter{limit: limit, window: window, hits: map[string]*rlEntry{}}
	go rl.gc()
	return rl
}

// Allow records one attempt for key and reports whether it is within budget,
// plus the time remaining until the window resets.
func (r *RateLimiter) Allow(key string) (bool, time.Duration) {
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.hits[key]
	if !ok || now.After(e.reset) {
		e = &rlEntry{reset: now.Add(r.window)}
		r.hits[key] = e
	}
	e.count++
	return e.count <= r.limit, e.reset.Sub(now)
}

func (r *RateLimiter) gc() {
	t := time.NewTicker(r.window)
	defer t.Stop()
	for range t.C {
		now := time.Now()
		r.mu.Lock()
		for k, e := range r.hits {
			if now.After(e.reset) {
				delete(r.hits, k)
			}
		}
		r.mu.Unlock()
	}
}

// Middleware limits by client IP + route.
func (r *RateLimiter) Middleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if ok, retry := r.Allow("ip:" + c.ClientIP() + ":" + c.FullPath()); !ok {
			tooMany(c, retry)
			return
		}
		c.Next()
	}
}

// AllowEmail applies the same budget to a normalized email (stops distributed
// guessing against a single account). Returns false after writing a 429.
func (r *RateLimiter) AllowEmail(c *gin.Context, email string) bool {
	if email == "" {
		return true
	}
	if ok, retry := r.Allow("email:" + c.FullPath() + ":" + email); !ok {
		tooMany(c, retry)
		return false
	}
	return true
}

func tooMany(c *gin.Context, retry time.Duration) {
	secs := int(retry.Seconds()) + 1
	c.Header("Retry-After", strconv.Itoa(secs))
	c.AbortWithStatusJSON(http.StatusTooManyRequests, apiErr("TOO_MANY_REQUESTS",
		"Demasiados intentos. Espera un minuto antes de volver a intentarlo."))
}

// ---------------------------------------------------------------------------
// Tenant isolation helpers
// ---------------------------------------------------------------------------

// authorizeProfile verifies the caller owns profileID (admins may access any).
// Writes a 404 (not 403, to avoid leaking existence) and returns false otherwise.
func (h *Handler) authorizeProfile(c *gin.Context, profileID uuid.UUID) bool {
	if profileID == uuid.Nil {
		c.AbortWithStatusJSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return false
	}
	if auth.IsAdmin(c) {
		return true
	}
	if !h.store.UserOwnsProfile(c, auth.UserID(c), profileID) {
		c.AbortWithStatusJSON(http.StatusNotFound, apiErr("NOT_FOUND", "Recurso no encontrado"))
		return false
	}
	return true
}

// profileParam parses :id as a profile UUID and authorizes it.
func (h *Handler) profileParam(c *gin.Context) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.AbortWithStatusJSON(http.StatusBadRequest, apiErr("INVALID_ID", "Identificador de perfil inválido"))
		return uuid.Nil, false
	}
	return id, h.authorizeProfile(c, id)
}

// internalError logs the real error server-side and returns a generic message.
func internalError(c *gin.Context, code string, err error) {
	log.Printf("[%s] %s %s: %v", code, c.Request.Method, c.FullPath(), err)
	c.AbortWithStatusJSON(http.StatusInternalServerError, apiErr(code, "Error interno del servidor"))
}
