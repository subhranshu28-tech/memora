#!/usr/bin/env bash
#
# Start Memora and a temporary Cloudflare quick tunnel.
#
#   MEMORA_PASSWORD='a long passphrase' CLOUDFLARED_BIN=/path/to/cloudflared pnpm public
#
# The tunnel URL is random and changes on every start. For a stable domain use
# a named tunnel with deploy/cloudflared.yml.example instead.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIND="${BIND:-127.0.0.1}"
PORT="${PORT:-4321}"

# Fall back to the gitignored local secrets file.
if [[ -z "${MEMORA_PASSWORD:-}" && -f "$ROOT/.env.local" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env.local"
  set +a
fi

if [[ -z "${MEMORA_PASSWORD:-}" ]]; then
  echo "Refusing to expose Memora without a password." >&2
  echo "Run: MEMORA_PASSWORD='a long passphrase' $0" >&2
  exit 1
fi

CF="${CLOUDFLARED_BIN:-}"
if [[ -z "$CF" ]]; then
  CF="$(command -v cloudflared || true)"
fi
if [[ -z "$CF" || ! -x "$CF" ]]; then
  echo "cloudflared not found. Set CLOUDFLARED_BIN=/path/to/cloudflared." >&2
  exit 1
fi

# Android/Termux has no /etc/resolv.conf, so Go's resolver cannot find DNS.
# Reuse the prefix resolver under proot when available.
CF_CMD=("$CF")
if [[ ! -e /etc/resolv.conf && -n "${PREFIX:-}" && -f "$PREFIX/etc/resolv.conf" ]] \
  && command -v proot >/dev/null 2>&1; then
  CF_CMD=(proot -b "$PREFIX/etc/resolv.conf:/etc/resolv.conf" "$CF")
fi

LOG_DIR="${TMPDIR:-${PREFIX:+$PREFIX/tmp}}"
LOG_DIR="${LOG_DIR:-/tmp}"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/memora-tunnel.$$.log"

cleanup() {
  # proot keeps cloudflared as a traced child, so signal the child first.
  if [[ -n "${CF_PID:-}" ]]; then
    pkill -TERM -P "$CF_PID" 2>/dev/null || true
    kill "$CF_PID" 2>/dev/null || true
  fi
  [[ -n "${SRV_PID:-}" ]] && kill "$SRV_PID" 2>/dev/null || true
  rm -f "$LOG"
}
trap cleanup EXIT INT TERM

HOST="$BIND" PORT="$PORT" node "$ROOT/src/server.js" &
SRV_PID=$!

echo "Starting Cloudflare quick tunnel…"
"${CF_CMD[@]}" tunnel --url "http://$BIND:$PORT" --no-autoupdate >"$LOG" 2>&1 &
CF_PID=$!

for ((i = 0; i < 120; i++)); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" 2>/dev/null | grep -v '^https://api\.' | head -1 || true)"
  if [[ -n "$URL" ]]; then
    echo
    echo "  Memora is live at: $URL"
    echo "  Basic auth is on. Use any username and your MEMORA_PASSWORD."
    echo "  Press Ctrl+C to stop."
    echo
    break
  fi
  if ! kill -0 "$CF_PID" 2>/dev/null; then
    echo "The tunnel exited. Log:" >&2
    tail -20 "$LOG" >&2
    exit 1
  fi
  sleep 0.5
done

wait
