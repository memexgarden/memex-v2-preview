#!/usr/bin/env bash

set -u
shopt -s nullglob

PORT="${MEMEX_WEB_PORT:-3002}"
HOST=127.0.0.1
CHECK_INTERVAL=15
URL="http://${HOST}:${PORT}/"

cleanup_listener() {
  if [ -n "${VITE_PID:-}" ] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill -TERM "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
}

stop_other_watchers() {
  local other_pids pid deadline
  other_pids=$(
    ps -axo pid=,command= |
      awk '/dev-landingpage-watch\.sh/ && $1 != '"$$"' { print $1 }'
  )

  if [ -n "${other_pids}" ]; then
    echo "Stopping existing landingpage watcher processes: ${other_pids}"
    echo "${other_pids}" | xargs -r kill -TERM
    # Bash can defer the trap until the current sleep or health check ends.
    deadline=$((SECONDS + CHECK_INTERVAL + 10))
    for pid in ${other_pids}; do
      while kill -0 "$pid" 2>/dev/null; do
        if [ "$SECONDS" -ge "$deadline" ]; then
          echo "Timed out waiting for landingpage watcher ${pid} to stop." >&2
          return 1
        fi
        sleep 0.2
      done
    done
  fi
}

handle_stop() {
  echo "landingpage watcher stopped by user"
  cleanup_listener
  exit 0
}

trap handle_stop INT TERM

stop_other_watchers || exit 1

while true; do
  EXISTING_LISTENERS=$(lsof -tiTCP:${PORT} -sTCP:LISTEN 2>/dev/null | tr '\n' ' ')
  if [ -n "${EXISTING_LISTENERS}" ]; then
    echo "Port ${PORT} is already in use (PIDs: ${EXISTING_LISTENERS})." >&2
    exit 1
  fi

  BUILD_TARGET=landingpage vite --port "${PORT}" --strictPort --host "${HOST}" --config touchpoints/web/vite.config.ts >/tmp/landing-page-watch.log 2>&1 &
  VITE_PID=$!
  echo "landingpage server started at ${URL} (pid ${VITE_PID})"

  while true; do
    sleep "${CHECK_INTERVAL}"

    if ! kill -0 "$VITE_PID" 2>/dev/null; then
      echo "landingpage process died; restarting..."
      cleanup_listener
      break
    fi

    if ! curl -fsS --max-time 5 "$URL" >/dev/null 2>&1; then
      echo "landingpage health check failed; restarting..."
      cleanup_listener
      break
    fi
  done

  wait "$VITE_PID" 2>/dev/null
  CODE=$?
  if [ "${CODE}" -ne 0 ] && [ "${CODE}" -ne 143 ]; then
    echo "landingpage exited with ${CODE}, restarting in 1s..."
    sleep 1
  fi
done
