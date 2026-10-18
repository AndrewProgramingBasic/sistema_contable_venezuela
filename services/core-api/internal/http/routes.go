package http

import (
	"time"

	"fiscal-saas/services/core-api/internal/ingest"
	"fiscal-saas/services/core-api/internal/store"

	"github.com/gin-gonic/gin"
)

type Server struct {
	router  *gin.Engine
	store   *store.Store
	ingest  *ingest.Handler
	handler *Handler
}

func NewServer(s *store.Store, ing *ingest.Handler) *Server {
	router := gin.Default()
	// Only trust X-Forwarded-For from private networks (the Next.js proxy).
	_ = router.SetTrustedProxies([]string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.1/32"})
	router.MaxMultipartMemory = 8 << 20

	router.Use(SecurityHeaders(), CORS(), LimitBody(maxRequestBody))

	h := NewHandler(s)
	srv := &Server{
		router:  router,
		store:   s,
		ingest:  ing,
		handler: h,
	}

	srv.setupRoutes()
	return srv
}

func (s *Server) setupRoutes() {
	// 5 attempts per minute per IP (route-scoped) and per target email.
	authLimiter := NewRateLimiter(5, time.Minute)
	s.handler.authLimiter = authLimiter

	v1 := s.router.Group("/v1")

	// Public endpoints
	v1.GET("/healthz", s.handler.Healthz)
	v1.POST("/auth/register", authLimiter.Middleware(), s.handler.Register)
	v1.POST("/auth/verify-email", authLimiter.Middleware(), s.handler.VerifyEmail)
	v1.POST("/auth/login", authLimiter.Middleware(), s.handler.Login)
	v1.POST("/auth/resend-code", authLimiter.Middleware(), s.handler.ResendVerificationCode)

	// Everything below requires a valid JWT; each handler additionally verifies
	// that the caller owns the tax profile it touches (tenant isolation).
	p := v1.Group("", RequireAuth())
	{
		p.GET("/auth/me", s.handler.GetMe)
		p.GET("/profiles", s.handler.ListProfiles)
		p.GET("/params/current", s.handler.GetCurrentParams)

		// Statements
		p.POST("/statements", s.ingest.UploadStatement)
		p.GET("/statements/:id", s.handler.GetStatement)

		// Transactions
		p.GET("/profiles/:id/transactions", s.handler.ListTransactions)
		p.PATCH("/transactions/:id", s.handler.UpdateTransaction)

		// Invoices
		p.GET("/profiles/:id/invoices", s.handler.ListInvoices)
		p.POST("/profiles/:id/invoices", s.handler.CreateInvoice)
		p.POST("/profiles/:id/invoices/ocr", s.handler.OCRInvoice)
		p.POST("/profiles/:id/invoices/parse-receipt", s.handler.OCRInvoice)
		p.GET("/invoices/:id/file", s.handler.GetInvoiceFile)

		// Reconciliations & suggestions
		p.POST("/profiles/:id/reconciliations", s.handler.Reconcile)
		p.GET("/profiles/:id/suggestions", s.handler.GetSuggestions)
		p.POST("/suggestions/:id/accept", s.handler.AcceptSuggestion)

		// Bridge Socio ↔ PyME
		p.POST("/links/:link_id/operations", s.handler.CreateBridgeOperation)
		p.GET("/links/:link_id/balance", s.handler.GetPartnerBalance)

		// Closings and ISLR
		p.POST("/profiles/:id/closings/:period", s.handler.MonthlyClose)
		p.GET("/profiles/:id/islr/estimate", s.handler.EstimateISLR)
	}
}

func (s *Server) Engine() *gin.Engine {
	return s.router
}
