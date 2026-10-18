package auth

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

const (
	ctxUserID = "auth.user_id"
	ctxRole   = "auth.role"
	ctxEmail  = "auth.email"

	RoleAdmin = "admin"
)

// SetPrincipal stores the authenticated user on the request context.
func SetPrincipal(c *gin.Context, cl *Claims) {
	c.Set(ctxUserID, cl.UserID)
	c.Set(ctxRole, cl.Role)
	c.Set(ctxEmail, cl.Email)
}

// UserID returns the authenticated user id, or uuid.Nil when absent.
func UserID(c *gin.Context) uuid.UUID {
	if v, ok := c.Get(ctxUserID); ok {
		if id, ok := v.(uuid.UUID); ok {
			return id
		}
	}
	return uuid.Nil
}

// Role returns the authenticated user role ("" when absent).
func Role(c *gin.Context) string {
	return c.GetString(ctxRole)
}

// IsAdmin reports whether the caller is a platform superadmin.
func IsAdmin(c *gin.Context) bool {
	return Role(c) == RoleAdmin
}
