package main

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"fiscal-saas/services/core-api/internal/auth"
	apphttp "fiscal-saas/services/core-api/internal/http"
	"fiscal-saas/services/core-api/internal/ingest"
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

	defaultDBURL := "postgres://aandra05:oz9yP%21%3BIQ6%3A7%5E%23V%23Qi%3Fb9Q72b%3A%2A%27%29.4@localhost:5432/seniat_banco?sslmode=disable&search_path=bancaria,public"
	dbURL := getEnv("DATABASE_URL", defaultDBURL)
	redisAddr := getEnv("REDIS_ADDR", "localhost:6379")
	storageDir := getEnv("STORAGE_DIR", filepath.Join(".", "storage"))
	tmpDir := getEnv("TMP_DIR", filepath.Join(".", "tmp"))
	port := getEnv("PORT", "8080")

	log.Printf("Connecting to PostgreSQL...")
	st, err := store.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("failed to connect to postgres: %v", err)
	}
	defer st.Close()

	// Seed superadmin user
	if err := auth.SeedAdminUser(ctx, st.Pool); err != nil {
		log.Printf("Warning: failed to seed admin user: %v", err)
	}

	var asynqClient *asynq.Client
	redisClient := asynq.NewClient(asynq.RedisClientOpt{Addr: redisAddr})
	asynqClient = redisClient
	defer asynqClient.Close()

	storage := &ingest.LocalStorage{BaseDir: storageDir}
	ingestCfg := ingest.IngestConfig{TmpDir: tmpDir}
	ingestHandler := ingest.NewHandler(ingestCfg, st, asynqClient, storage)

	server := apphttp.NewServer(st, ingestHandler)

	log.Printf("Starting core-api HTTP server on port %s...", port)
	if err := server.Engine().Run(":" + port); err != nil {
		log.Fatalf("server error: %v", err)
	}
}

