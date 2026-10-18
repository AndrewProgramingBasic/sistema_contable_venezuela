package main

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"fiscal-saas/services/core-api/internal/ingest"
	"fiscal-saas/services/core-api/internal/ingest/pdfclient"
	"fiscal-saas/services/core-api/internal/store"

	"github.com/hibiken/asynq"
)

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}

func main() {
	ctx := context.Background()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL is required (credentials are never hard-coded)")
	}
	redisAddr := getEnv("REDIS_ADDR", "localhost:6379")
	pdfWorkerURL := getEnv("PDF_WORKER_URL", "http://localhost:8001")
	internalToken := os.Getenv("INTERNAL_TOKEN")
	tmpDir := getEnv("TMP_DIR", filepath.Join(".", "tmp"))

	log.Printf("Starting asynq worker connecting to PostgreSQL...")
	st, err := store.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("failed to connect to postgres: %v", err)
	}
	defer st.Close()

	pdfClient := pdfclient.New(pdfWorkerURL, internalToken)
	w := ingest.NewWorker(st.Pool, st, pdfClient, tmpDir)

	srv := asynq.NewServer(
		asynq.RedisClientOpt{Addr: redisAddr},
		asynq.Config{
			Concurrency: 4,
			Queues: map[string]int{
				"ingest":  6,
				"default": 3,
			},
		},
	)

	mux := asynq.NewServeMux()
	mux.HandleFunc(ingest.TypeParseStatement, w.HandleParseStatement)

	log.Printf("Asynq worker running on queue ingest & default...")
	if err := srv.Run(mux); err != nil {
		log.Fatalf("asynq worker error: %v", err)
	}
}
