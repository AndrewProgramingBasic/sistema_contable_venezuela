# Multi-stage Dockerfile for Go 1.24 Core API & Worker
FROM golang:1.24-alpine AS builder

ENV GOTOOLCHAIN=auto

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY migrations/ ./migrations/

RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /bin/api ./cmd/api && \
    CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /bin/worker ./cmd/worker

FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata curl && \
    addgroup -g 10001 -S appgroup && \
    adduser -u 10001 -S appuser -G appgroup

WORKDIR /app

COPY --from=builder /bin/api /usr/local/bin/core-api
COPY --from=builder /bin/worker /usr/local/bin/core-worker
COPY migrations/ ./migrations/

RUN mkdir -p /data/storage /data/tmp && \
    chown -R appuser:appgroup /data /app

USER appuser

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:8080/v1/healthz || exit 1

CMD ["/usr/local/bin/core-api"]

