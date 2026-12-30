#!/bin/sh
# Self-healing launcher for the department Ubuntu container (backend 8000 + frontend 3000).
# Usage: sh scripts/run_container.sh [start|stop|restart|status]
set -eu

APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
PID_DIR="$APP_DIR/.pids"
LOG_DIR="${LOG_DIR:-$HOME}"
ACTION="${1:-start}"

export PATH="$HOME/.local/bin:$PATH"

mkdir -p "$PID_DIR"

is_running() {
  [ -f "$1" ] || return 1
  pid="$(cat "$1" 2>/dev/null || true)"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

stop_service() {
  name="$1"
  pattern="$2"
  pid_file="$PID_DIR/$name.watch.pid"
  if is_running "$pid_file"; then
    kill "$(cat "$pid_file")" 2>/dev/null || true
  fi
  rm -f "$pid_file"
  pkill -f "$pattern" 2>/dev/null || true
}

start_watchdog() {
  name="$1"
  cmd="$2"
  log_file="$LOG_DIR/$name.log"
  pid_file="$PID_DIR/$name.watch.pid"

  if is_running "$pid_file"; then
    echo "[$name] watchdog already running (pid $(cat "$pid_file"))"
    return 0
  fi

  nohup sh -c "
    export PATH=\"\$HOME/.local/bin:\$PATH\"
    cd \"$APP_DIR\"
    while true; do
      echo \"[\$(date -u '+%Y-%m-%dT%H:%M:%SZ')] starting $name\" >> \"$log_file\"
      $cmd >> \"$log_file\" 2>&1 || true
      echo \"[\$(date -u '+%Y-%m-%dT%H:%M:%SZ')] $name exited; restarting in 2s\" >> \"$log_file\"
      sleep 2
    done
  " >/dev/null 2>&1 &
  echo $! > "$pid_file"
  echo "[$name] started watchdog (pid $!)"
}

case "$ACTION" in
  start)
    # Clean up any legacy non-watched instances before starting supervised loops.
    if ! is_running "$PID_DIR/backend.watch.pid"; then
      pkill -f "uvicorn backend.main:app" 2>/dev/null || true
    fi
    if ! is_running "$PID_DIR/frontend.watch.pid"; then
      pkill -f "scripts/serve_dist.py" 2>/dev/null || true
    fi
    start_watchdog "backend" "uvicorn backend.main:app --host 0.0.0.0 --port 8000"
    start_watchdog "frontend" "python3 scripts/serve_dist.py"
    sleep 2
    echo "--- health ---"
    curl -sS --max-time 4 http://127.0.0.1:8000/api/health || echo "backend not ready yet"
    echo
    echo "--- frontend ---"
    curl -sI --max-time 4 http://127.0.0.1:3000/ | head -n 3 || echo "frontend not ready yet"
    ;;
  stop)
    stop_service "backend" "uvicorn backend.main:app"
    stop_service "frontend" "scripts/serve_dist.py"
    echo "Stopped backend and frontend."
    ;;
  restart)
    "$0" stop
    sleep 1
    "$0" start
    ;;
  status)
    echo "backend watchdog: $(is_running "$PID_DIR/backend.watch.pid" && echo "UP ($(cat "$PID_DIR/backend.watch.pid"))" || echo "DOWN")"
    echo "frontend watchdog: $(is_running "$PID_DIR/frontend.watch.pid" && echo "UP ($(cat "$PID_DIR/frontend.watch.pid"))" || echo "DOWN")"
    echo "--- health ---"
    curl -sS --max-time 4 http://127.0.0.1:8000/api/health || echo "UNREACHABLE"
    echo
    echo "--- frontend ---"
    curl -sI --max-time 4 http://127.0.0.1:3000/ | head -n 3 || echo "UNREACHABLE"
    ;;
  *)
    echo "Usage: sh scripts/run_container.sh [start|stop|restart|status]" >&2
    exit 2
    ;;
esac
