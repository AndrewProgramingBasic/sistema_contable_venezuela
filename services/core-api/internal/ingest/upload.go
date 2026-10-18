package ingest

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"fiscal-saas/services/core-api/internal/auth"
	"fiscal-saas/services/core-api/internal/store"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/hibiken/asynq"
)

type Storage interface {
	PutFile(ctx *gin.Context, key string, srcPath string) error
	GetFilePath(key string) string
}

type LocalStorage struct {
	BaseDir string
}

// resolve maps a storage key to a path inside BaseDir, rejecting traversal.
func (l *LocalStorage) resolve(key string) (string, error) {
	base, err := filepath.Abs(l.BaseDir)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(base, filepath.Clean("/"+key))
	if dest != base && !strings.HasPrefix(dest, base+string(filepath.Separator)) {
		return "", errors.New("storage key escapes base directory")
	}
	return dest, nil
}

func (l *LocalStorage) PutFile(ctx *gin.Context, key string, srcPath string) error {
	destPath, err := l.resolve(key)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(destPath), 0755); err != nil {
		return err
	}
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	dst, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	defer dst.Close()

	_, err = io.Copy(dst, src)
	return err
}

func (l *LocalStorage) GetFilePath(key string) string {
	p, err := l.resolve(key)
	if err != nil {
		return ""
	}
	return p
}

type IngestConfig struct {
	TmpDir string
}

type Handler struct {
	cfg     IngestConfig
	store   *store.Store
	queue   *asynq.Client
	storage Storage
}

func NewHandler(cfg IngestConfig, s *store.Store, q *asynq.Client, st Storage) *Handler {
	return &Handler{
		cfg:     cfg,
		store:   s,
		queue:   q,
		storage: st,
	}
}

func apiErr(code, msg string) gin.H {
	return gin.H{"error": gin.H{"code": code, "message": msg}}
}

func (h *Handler) UploadStatement(c *gin.Context) {
	profileIDStr := c.PostForm("tax_profile_id")
	if profileIDStr == "" {
		profileIDStr = c.PostForm("profile_id")
	}
	if profileIDStr == "" {
		profileIDStr = c.Query("tax_profile_id")
	}
	if profileIDStr == "" {
		profileIDStr = c.Query("profile_id")
	}

	var profileID uuid.UUID
	var err error
	if profileIDStr != "" {
		profileID, err = uuid.Parse(profileIDStr)
		if err != nil {
			c.JSON(http.StatusBadRequest, apiErr("INVALID_PROFILE_ID", "tax_profile_id is not a valid UUID"))
			return
		}
	} else if h.store != nil && h.store.Pool != nil {
		// Default to the caller's own first profile (never another tenant's).
		err = h.store.Pool.QueryRow(c, `SELECT id FROM tax_profiles WHERE user_id = $1 ORDER BY created_at LIMIT 1`,
			auth.UserID(c)).Scan(&profileID)
		if err != nil {
			c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "tax_profile_id is required"))
			return
		}
	} else {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "tax_profile_id is required"))
		return
	}

	// The uploader is the authenticated caller, who must own the profile.
	userID := auth.UserID(c)
	if h.store != nil && h.store.Pool != nil && !auth.IsAdmin(c) && !h.store.UserOwnsProfile(c, userID, profileID) {
		c.JSON(http.StatusNotFound, apiErr("PROFILE_NOT_FOUND", "Profile does not exist"))
		return
	}

	fh, err := c.FormFile("file")
	if err != nil || fh.Size == 0 || fh.Size > 20<<20 {
		c.JSON(http.StatusRequestEntityTooLarge, apiErr("FILE_TOO_LARGE", "File size exceeds 20 MB limit"))
		return
	}
	src, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Could not open uploaded file"))
		return
	}
	defer src.Close()

	// 1) Verify magic bytes %PDF-
	head := make([]byte, 5)
	if _, err := io.ReadFull(src, head); err != nil || string(head) != "%PDF-" {
		c.JSON(http.StatusUnprocessableEntity, apiErr("PDF_CORRUPTED", "Invalid PDF format, missing magic header %PDF-"))
		return
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Could not rewind stream"))
		return
	}

	// 2) Streaming SHA-256 and temporary copy
	if err := os.MkdirAll(h.cfg.TmpDir, 0755); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Could not create tmp dir"))
		return
	}
	tmp, err := os.CreateTemp(h.cfg.TmpDir, "stmt-*.pdf")
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Could not create tmp file"))
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()

	hasher := sha256.New()
	if _, err := io.Copy(io.MultiWriter(tmp, hasher), src); err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Failed to compute stream hash"))
		return
	}
	sum := hex.EncodeToString(hasher.Sum(nil))

	// 3) File-level idempotency via store.InsertStatementIfAbsent
	st, created, err := h.store.InsertStatementIfAbsent(c, store.NewStatement{
		TaxProfileID:     profileID,
		FileSHA256:       sum,
		OriginalFilename: sanitizeFilename(fh.Filename),
		UploadedBy:       userID,
	})
	if err != nil {
		log.Printf("[UploadStatement] insert: %v", err)
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "No se pudo registrar el extracto"))
		return
	}
	if !created {
		c.JSON(http.StatusOK, gin.H{"statement_id": st.ID, "status": st.Status, "duplicate": true})
		return
	}

	// 4) Storage + queue
	key := fmt.Sprintf("statements/%s/%s.pdf", profileID, sum)
	if err := h.storage.PutFile(c, key, tmp.Name()); err != nil {
		_ = h.store.MarkStatementFailed(c, st.ID, "STORAGE_ERROR", err.Error())
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Failed to persist file in storage"))
		return
	}

	storedPath := h.storage.GetFilePath(key)
	payload, _ := json.Marshal(ParsePayload{StatementID: st.ID})

	if h.queue != nil {
		task := asynq.NewTask(TypeParseStatement, payload,
			asynq.TaskID(st.ID.String()), asynq.MaxRetry(3), asynq.Timeout(90*time.Second), asynq.Queue("ingest"))
		if _, err := h.queue.EnqueueContext(c, task); err != nil && !errors.Is(err, asynq.ErrTaskIDConflict) {
			_ = h.store.MarkStatementFailed(c, st.ID, "QUEUE_ERROR", err.Error())
			c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", "Failed to enqueue task"))
			return
		}
	}

	_ = h.store.SetStatementStatus(c, st.ID, "queued", storedPath)
	c.JSON(http.StatusAccepted, gin.H{"statement_id": st.ID, "status": "queued"})
}

// sanitizeFilename keeps only a display-safe base name for the original
// upload (stored for reference; never used to build filesystem paths).
func sanitizeFilename(name string) string {
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	var b strings.Builder
	for _, r := range name {
		switch {
		case r < 0x20 || r == 0x7f, strings.ContainsRune(`<>:"/\\|?*`, r):
			b.WriteRune('_')
		default:
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(b.String())
	if r := []rune(out); len(r) > 120 {
		out = string(r[:120])
	}
	if out == "" || out == "." || out == ".." {
		out = "extracto.pdf"
	}
	return out
}
