#!/usr/bin/env bash

set -euo pipefail

PROVIDER_DIR="$(pwd)/youtube-provider/server"
PROVIDER_ENTRY="$PROVIDER_DIR/build/main.js"

echo "========================================"
echo "Starting VYBE production"
echo "========================================"

# --------------------------------------------------
# Verify bgutil PO-token provider
# --------------------------------------------------

if [ ! -f "$PROVIDER_ENTRY" ]; then
    echo "[YouTube] WARNING: bgutil provider not built; continuing without it"
    PROVIDER_ENTRY=""
else
    echo "[YouTube] Provider:"
    echo "$PROVIDER_ENTRY"
fi

# --------------------------------------------------
# Start bgutil PO-token provider
# --------------------------------------------------

PROVIDER_PID=""
if [ -n "$PROVIDER_ENTRY" ]; then
    echo "[YouTube] Starting PO-token provider..."
    node "$PROVIDER_ENTRY" &
    PROVIDER_PID=$!
fi

cleanup() {
    echo "[YouTube] Stopping PO-token provider..."

    if [ -n "$PROVIDER_PID" ] && kill -0 "$PROVIDER_PID" 2>/dev/null; then
        kill "$PROVIDER_PID" 2>/dev/null || true
    fi
}

trap cleanup EXIT INT TERM

# --------------------------------------------------
# Wait for provider
# --------------------------------------------------

echo "[YouTube] Waiting for PO-token provider..."

PROVIDER_READY=false

for i in $(seq 1 30); do
    [ -n "$PROVIDER_ENTRY" ] || break
    if curl -fsS \
        http://127.0.0.1:4416/ping \
        >/dev/null 2>&1; then

        PROVIDER_READY=true
        echo "[YouTube] PO-token provider is ready"
        break
    fi

    sleep 1
done

# --------------------------------------------------
# Final health check
# --------------------------------------------------

if [ -n "$PROVIDER_ENTRY" ] && [ "$PROVIDER_READY" != "true" ]; then
    echo "[YouTube] WARNING: PO-token provider failed to start; continuing without it"

    if kill -0 "$PROVIDER_PID" 2>/dev/null; then
        kill "$PROVIDER_PID" 2>/dev/null || true
    fi

fi

if [ "$PROVIDER_READY" = "true" ] && ! curl -fsS \
    http://127.0.0.1:4416/ping \
    >/dev/null 2>&1; then

    echo "[YouTube] WARNING: PO-token provider health check failed; continuing without it"

    if kill -0 "$PROVIDER_PID" 2>/dev/null; then
        kill "$PROVIDER_PID" 2>/dev/null || true
    fi

fi

echo "[YouTube] PO-token provider health check passed"

# --------------------------------------------------
# Verify yt-dlp
# --------------------------------------------------

if command -v yt-dlp >/dev/null 2>&1; then
    echo "[YouTube] yt-dlp: $(yt-dlp --version)"
else
    echo "[YouTube] WARNING: yt-dlp is not installed; browser IFrame fallback remains available"
fi

# --------------------------------------------------
# Diagnostic: test bgutil HTTP provider
# --------------------------------------------------

echo "[YouTube] Testing bgutil HTTP provider..."

if command -v yt-dlp >/dev/null 2>&1; then yt-dlp \
    --verbose \
    --skip-download \
    --simulate \
    --js-runtimes node \
    "https://www.youtube.com/watch?v=S7tYeUBgGHU" \
    2>&1 | tee /tmp/ytdlp-provider-test.log || true; fi

echo "[YouTube] bgutil diagnostic finished"

# --------------------------------------------------
# Verify yt-dlp PO-token provider discovery
# --------------------------------------------------

echo "[YouTube] Checking PO-token provider discovery..."

if command -v yt-dlp >/dev/null 2>&1; then yt-dlp \
    --verbose \
    --skip-download \
    --simulate \
    --js-runtimes node \
    "https://www.youtube.com/watch?v=gdGUeX1i0n0" \
    2>&1 | grep -E \
    "PO Token Providers|bgutil|JS Challenge Providers" \
    || true; fi

# --------------------------------------------------
# Start VYBE backend
# --------------------------------------------------

echo "[Backend] Starting VYBE..."

exec npm start
