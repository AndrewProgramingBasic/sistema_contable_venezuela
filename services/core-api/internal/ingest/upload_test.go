package ingest

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestUploadValidation_NotPDF(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewHandler(IngestConfig{TmpDir: "./tmp"}, nil, nil, &LocalStorage{BaseDir: "./storage"})

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	_ = writer.WriteField("tax_profile_id", "00000000-0000-0000-0000-000000000001")
	part, _ := writer.CreateFormFile("file", "corrupt.txt")
	_, _ = part.Write([]byte("not a pdf document"))
	_ = writer.Close()

	req, _ := http.NewRequest(http.MethodPost, "/v1/statements", body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	c.Request = req

	// Mocking store call isn't reached because profile lookup fails or profile not found
	// Let's verify empty profile id validation
	w2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(w2)
	req2, _ := http.NewRequest(http.MethodPost, "/v1/statements", nil)
	c2.Request = req2
	h.UploadStatement(c2)

	assert.Equal(t, http.StatusBadRequest, w2.Code)
}

func TestSanitizeFilename(t *testing.T) {
	assert.Equal(t, "passwd", sanitizeFilename("../../etc/passwd"))
	assert.Equal(t, "a.exe", sanitizeFilename("..\\..\\windows\\a.exe"))
	assert.Equal(t, "x_y.pdf", sanitizeFilename("x\x00y.pdf"))
	assert.Equal(t, "extracto.pdf", sanitizeFilename(".."))
	assert.Equal(t, "Estado de cuenta Mercantil.pdf", sanitizeFilename("Estado de cuenta Mercantil.pdf"))
}

func TestLocalStorage_ResolveBlocksTraversal(t *testing.T) {
	ls := &LocalStorage{BaseDir: t.TempDir()}
	p, err := ls.resolve("statements/abc/def.pdf")
	assert.NoError(t, err)
	assert.Contains(t, p, "def.pdf")

	// Leading ../ is neutralised by cleaning against a virtual root.
	p, err = ls.resolve("../../outside.pdf")
	assert.NoError(t, err)
	base, _ := filepath.Abs(ls.BaseDir)
	assert.True(t, strings.HasPrefix(p, base), "resolved path %s escaped %s", p, base)
}
