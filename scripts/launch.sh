#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

FRONTEND="solid"
BACKEND="auto"
PORT="4325"
PROFILE_DIR="${WORKBENCH_PROFILE_DIR:-}"
DATA_DIR="${WORKBENCH_DATA_DIR:-}"
OPEN_BROWSER="1"

usage() {
  cat <<'EOF'
Usage: scripts/launch.sh [options]

Options:
  --frontend <solid|react|angular>  Frontend bundle to serve (default: solid)
  --backend <auto|rust|node|bun>    Backend runtime (default: auto)
  --port <port>                     API / single-port listen port (default: 4325)
  --profile <dir>                   Override WORKBENCH_PROFILE_DIR
  --data <dir>                      Override WORKBENCH_DATA_DIR
  --no-open                         Do not open the browser automatically
  -h, --help                        Show this help
EOF
}

ORIG_ARGS=("$@")

while [[ $# -gt 0 ]]; do
  case "$1" in
    --frontend)
      FRONTEND="${2:-}"
      shift 2
      ;;
    --backend)
      BACKEND="${2:-}"
      shift 2
      ;;
    --port)
      PORT="${2:-}"
      shift 2
      ;;
    --profile)
      PROFILE_DIR="${2:-}"
      shift 2
      ;;
    --data)
      DATA_DIR="${2:-}"
      shift 2
      ;;
    --no-open)
      OPEN_BROWSER="0"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$FRONTEND" in
  solid|react|angular) ;;
  *)
    echo "Invalid --frontend '$FRONTEND' (expected solid, react, or angular)" >&2
    exit 2
    ;;
esac

case "$BACKEND" in
  auto|rust|node|bun) ;;
  *)
    echo "Invalid --backend '$BACKEND' (expected auto, rust, node, or bun)" >&2
    exit 2
    ;;
esac

RUST_BIN="$REPO_ROOT/backends/rust-axum-app/target/release/job-workbench-rust"

if [[ "$BACKEND" == "auto" ]]; then
  if [[ -x "$RUST_BIN" ]]; then
    BACKEND="rust"
  elif command -v node >/dev/null 2>&1; then
    BACKEND="node"
  elif command -v bun >/dev/null 2>&1; then
    BACKEND="bun"
  elif command -v nix >/dev/null 2>&1 && [[ -z "${IN_NIX_SHELL:-}" ]]; then
    exec nix develop "$REPO_ROOT#run" --command bash "$0" "${ORIG_ARGS[@]}"
  else
    echo "No usable backend runtime found (rust binary, node, bun, or nix)." >&2
    exit 1
  fi
fi

# Ensure node/npm is available if we need to build the frontend or run node/preview
if [[ ! -f "$REPO_ROOT/frontends/${FRONTEND}-app/dist/index.html" || "$BACKEND" != "rust" ]]; then
  if ! command -v node >/dev/null 2>&1; then
    if command -v nix >/dev/null 2>&1 && [[ -z "${IN_NIX_SHELL:-}" ]]; then
      exec nix develop "$REPO_ROOT#run" --command bash "$0" "${ORIG_ARGS[@]}"
    fi
    echo "node is required to build or preview the frontend." >&2
    exit 1
  fi
fi

if [[ -z "$DATA_DIR" ]]; then
  DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/job-workbench"
fi
mkdir -p "$DATA_DIR"

if [[ -z "$PROFILE_DIR" ]]; then
  PERSONAL_PROFILE="${XDG_CONFIG_HOME:-$HOME/.config}/job-workbench/personal"
  if [[ -d "$PERSONAL_PROFILE" && -f "$PERSONAL_PROFILE/profile.json" ]]; then
    PROFILE_DIR="$PERSONAL_PROFILE"
  else
    PROFILE_DIR="$REPO_ROOT/profiles/example"
  fi
fi

DIST_DIR="$REPO_ROOT/frontends/${FRONTEND}-app/dist"
if [[ ! -f "$DIST_DIR/index.html" ]]; then
  echo "Building @job-workbench/${FRONTEND}-app..."
  npm --prefix "$REPO_ROOT" --workspace="@job-workbench/${FRONTEND}-app" run build
fi

export WORKBENCH_HOST="127.0.0.1"
export WORKBENCH_PORT="$PORT"
export WORKBENCH_DATA_DIR="$DATA_DIR"
export WORKBENCH_PROFILE_DIR="$PROFILE_DIR"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" >/dev/null 2>&1; then
      kill "$pid" >/dev/null 2>&1 || true
    fi
  done
}
trap cleanup EXIT INT TERM

open_url() {
  local url="$1"
  if [[ "$OPEN_BROWSER" != "1" ]]; then
    return
  fi
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 &
  fi
}

wait_for_health() {
  local base_url="$1"
  local i=0
  while [[ $i -lt 50 ]]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -sf "${base_url}/health/ready" >/dev/null 2>&1; then
        return 0
      fi
    elif command -v node >/dev/null 2>&1; then
      if node -e "fetch('${base_url}/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then
        return 0
      fi
    fi
    sleep 0.2
    i=$((i + 1))
  done
  return 1
}

API_URL="http://127.0.0.1:${PORT}"

if [[ "$BACKEND" == "rust" ]]; then
  if [[ ! -x "$RUST_BIN" ]]; then
    echo "Rust release binary not found at $RUST_BIN" >&2
    exit 1
  fi
  export WORKBENCH_STATIC_DIR="$DIST_DIR"
  "$RUST_BIN" &
  PIDS+=("$!")

  if ! wait_for_health "$API_URL"; then
    echo "Backend failed health check on ${API_URL}/health/ready" >&2
    exit 1
  fi

  LAUNCH_URL="$API_URL"
  if [[ "$PORT" != "4325" ]]; then
    LAUNCH_URL="${API_URL}/?api=${API_URL}"
  fi
  echo "job-workbench ready at ${LAUNCH_URL} (backend=rust, frontend=${FRONTEND}, profile=${PROFILE_DIR})"
  open_url "$LAUNCH_URL"
  wait "${PIDS[0]}"
else
  if [[ "$BACKEND" == "bun" ]]; then
    bun run "$REPO_ROOT/backends/ts-hono-app/src/bun-server.ts" &
  else
    node --experimental-strip-types "$REPO_ROOT/backends/ts-hono-app/src/node-server.ts" &
  fi
  PIDS+=("$!")

  if ! wait_for_health "$API_URL"; then
    echo "Backend failed health check on ${API_URL}/health/ready" >&2
    exit 1
  fi

  UI_PORT=$((PORT + 100))
  npm --prefix "$REPO_ROOT" --workspace="@job-workbench/${FRONTEND}-app" run preview -- --host 127.0.0.1 --port "$UI_PORT" >/dev/null 2>&1 &
  PIDS+=("$!")

  LAUNCH_URL="http://127.0.0.1:${UI_PORT}/?api=${API_URL}"
  echo "job-workbench ready at ${LAUNCH_URL} (backend=${BACKEND}, frontend=${FRONTEND}, profile=${PROFILE_DIR})"
  open_url "$LAUNCH_URL"
  wait "${PIDS[0]}"
fi
