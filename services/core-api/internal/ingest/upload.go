package ingest

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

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

func (l *LocalStorage) PutFile(ctx *gin.Context, key string, srcPath string) error {
	destPath := filepath.Join(l.BaseDir, key)
	if err := os.MkdirAll(filepath.Dir(destPath), 0755); err != nil {
		return err
	}
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	dst, err := os.Create(destPath)
	if err != nil {
		return err
	}
	defer dst.Close()

	_, err = io.Copy(dst, src)
	return err
}

func (l *LocalStorage) GetFilePath(key string) string {
	return filepath.Join(l.BaseDir, key)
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
		err = h.store.Pool.QueryRow(c, `SELECT id FROM tax_profiles ORDER BY created_at LIMIT 1`).Scan(&profileID)
		if err != nil {
			c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "tax_profile_id is required"))
			return
		}
	} else {
		c.JSON(http.StatusBadRequest, apiErr("BAD_REQUEST", "tax_profile_id is required"))
		return
	}

	// In a real environment, user comes from JWT auth. For now, fetch profile's owner or use mock user
	var userID uuid.UUID
	if h.store != nil && h.store.Pool != nil {
		err = h.store.Pool.QueryRow(c, `SELECT user_id FROM tax_profiles WHERE id = $1`, profileID).Scan(&userID)
		if err != nil {
			c.JSON(http.StatusNotFound, apiErr("PROFILE_NOT_FOUND", "Profile does not exist"))
			return
		}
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
		OriginalFilename: fh.Filename,
		UploadedBy:       userID,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, apiErr("INTERNAL_ERROR", err.Error()))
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

