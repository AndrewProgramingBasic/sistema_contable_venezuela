package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"fiscal-saas/services/core-api/internal/auth"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func init() { gin.SetMode(gin.TestMode) }

func protectedEngine() *gin.Engine {
	r := gin.New()
	r.Use(SecurityHeaders())
	r.GET("/p", RequireAuth(), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"uid": auth.UserID(c), "role": auth.Role(c)})
	})
	return r
}

func TestRequireAuth_RejectsMissingAndInvalidTokens(t *testing.T) {
	r := protectedEngine()
	for _, hdr := range []string{"", "Bearer", "Bearer garbage", "Basic abc"} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/p", nil)
		if hdr != "" {
			req.Header.Set("Authorization", hdr)
		}
		r.ServeHTTP(w, req)
		assert.Equal(t, http.StatusUnauthorized, w.Code, "header %q", hdr)
		assert.NotContains(t, w.Body.String(), "signature", "must not leak JWT internals")
	}
}

func TestRequireAuth_AcceptsValidToken(t *testing.T) {
	uid := uuid.New()
	tok, err := auth.GenerateJWT(uid, "x@y.co", "owner", "X", time.Minute)
	require.NoError(t, err)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/p", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	protectedEngine().ServeHTTP(w, req)

	require.Equal(t, http.StatusOK, w.Code)
	var body map[string]string
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, uid.String(), body["uid"])
}

func TestSecurityHeaders(t *testing.T) {
	w := httptest.NewRecorder()
	protectedEngine().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/p", nil))
	assert.Equal(t, "nosniff", w.Header().Get("X-Content-Type-Options"))
	assert.Equal(t, "DENY", w.Header().Get("X-Frame-Options"))
	assert.Equal(t, "no-store", w.Header().Get("Cache-Control"))
}

func TestCORS_DoesNotReflectUnknownOrigins(t *testing.T) {
	t.Setenv("CORS_ALLOWED_ORIGINS", "https://sistema.example.com")
	r := gin.New()
	r.Use(CORS())
	r.GET("/x", func(c *gin.Context) { c.Status(http.StatusOK) })

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/x", nil)
	req.Header.Set("Origin", "https://evil.example")
	r.ServeHTTP(w, req)
	assert.Empty(t, w.Header().Get("Access-Control-Allow-Origin"))

	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/x", nil)
	req.Header.Set("Origin", "https://sistema.example.com")
	r.ServeHTTP(w, req)
	assert.Equal(t, "https://sistema.example.com", w.Header().Get("Access-Control-Allow-Origin"))
}

func TestRateLimiter_BlocksAfterFiveAttempts(t *testing.T) {
	rl := NewRateLimiter(5, time.Minute)
	r := gin.New()
	r.POST("/v1/auth/login", rl.Middleware(), func(c *gin.Context) { c.Status(http.StatusOK) })

	codes := []int{}
	for i := 0; i < 7; i++ {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/v1/auth/login", nil)
		req.RemoteAddr = "203.0.113.7:1234"
		r.ServeHTTP(w, req)
		codes = append(codes, w.Code)
	}
	assert.Equal(t, []int{200, 200, 200, 200, 200, 429, 429}, codes)

	// A different client IP still has budget.
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/login", nil)
	req.RemoteAddr = "203.0.113.8:1234"
	r.ServeHTTP(w, req)
	assert.Equal(t, http.StatusOK, w.Code)
}

func TestRateLimiter_WindowResets(t *testing.T) {
	rl := &RateLimiter{limit: 1, window: 20 * time.Millisecond, hits: map[string]*rlEntry{}}
	ok, _ := rl.Allow("k")
	assert.True(t, ok)
	ok, _ = rl.Allow("k")
	assert.False(t, ok)
	time.Sleep(30 * time.Millisecond)
	ok, _ = rl.Allow("k")
	assert.True(t, ok)
}

func TestLimitBody(t *testing.T) {
	r := gin.New()
	r.Use(LimitBody(10))
	r.POST("/x", func(c *gin.Context) { c.Status(http.StatusOK) })
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/x", nil)
	req.ContentLength = 11
	r.ServeHTTP(w, req)
	assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
}

func TestSafeUploadExt(t *testing.T) {
	cases := map[string]bool{
		"factura.PDF":            true,
		"foto.jpeg":              true,
		"recibo.webp":            true,
		"../../etc/passwd":       false,
		"shell.php":              false,
		"evil.html":              false,
		"x.svg":                  false,
		"..\\..\\windows\\a.exe": false,
	}
	for name, want := range cases {
		_, ok := safeUploadExt(name)
		assert.Equal(t, want, ok, name)
	}
}

func TestWithinDir(t *testing.T) {
	base := filepath.Join("data", "invoices", "p1")
	assert.True(t, withinDir(filepath.Join(base, "a.webp"), base))
	assert.False(t, withinDir(filepath.Join(base, "..", "p2", "a.webp"), base))
	assert.False(t, withinDir(filepath.Join(base, "..", "..", "secret"), base))
}

func TestNormalizeEmail(t *testing.T) {
	ok := []string{"Ana@Example.com ", "a.b+c@sub.dominio.ve"}
	bad := []string{"", "no-at-sign", "a@b", "victim@x.com\r\nBcc: attacker@y.com", "Ana <ana@x.com>", "a@x.com>"}
	for _, e := range ok {
		_, valid := normalizeEmail(e)
		assert.True(t, valid, e)
	}
	for _, e := range bad {
		_, valid := normalizeEmail(e)
		assert.False(t, valid, e)
	}
}

func TestInputValidators(t *testing.T) {
	assert.True(t, periodRe.MatchString("2026-09"))
	assert.False(t, periodRe.MatchString("2026-13"))
	assert.False(t, periodRe.MatchString("2026-09'; DROP TABLE x;--"))
	assert.True(t, validDateParam(""))
	assert.True(t, validDateParam("2026-02-28"))
	assert.False(t, validDateParam("2026-02-30"))
	assert.False(t, validDateParam("1 OR 1=1"))
	assert.True(t, identRe.MatchString("pago_factura"))
	assert.False(t, identRe.MatchString("x'::text"))
	assert.False(t, supportURLRe.MatchString("javascript:alert(1)"))
	assert.True(t, supportURLRe.MatchString("/v1/invoices/"+uuid.NewString()+"/file"))
}

func TestAuthorizeProfile_RejectsNilProfile(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	h := &Handler{}
	assert.False(t, h.authorizeProfile(c, uuid.Nil))
	assert.Equal(t, http.StatusNotFound, w.Code)
}

func TestAuthorizeProfile_AdminBypass(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	auth.SetPrincipal(c, &auth.Claims{UserID: uuid.New(), Role: auth.RoleAdmin})
	h := &Handler{} // no store needed: admins skip the ownership query
	assert.True(t, h.authorizeProfile(c, uuid.New()))
}
