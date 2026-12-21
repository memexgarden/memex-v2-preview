#!/bin/sh
set -eu

storage_root="${QDRANT_STORAGE_ROOT:-/qdrant/storage}"
write_api_key="${QDRANT__SERVICE__API_KEY:-${QDRANT_API_KEY:-}}"
read_api_key="${QDRANT__SERVICE__READ_ONLY_API_KEY:-${QDRANT_READ_API_KEY:-}}"

: "${write_api_key:?Set QDRANT__SERVICE__API_KEY or QDRANT_API_KEY}"

# Enforce Railway's volume mount contract when running on Railway, while
# allowing standard Docker Compose / container volume mounts elsewhere.
if [ -n "${RAILWAY_SERVICE_ID:-}" ] || [ -n "${RAILWAY_VOLUME_MOUNT_PATH:-}" ]; then
    : "${RAILWAY_VOLUME_MOUNT_PATH:?Attach a persistent Railway volume at ${storage_root}}"
    if [ "$RAILWAY_VOLUME_MOUNT_PATH" != "$storage_root" ]; then
        echo "Qdrant requires its Railway volume at ${storage_root}" >&2
        exit 1
    fi
fi

if [ -n "$read_api_key" ]; then
    if [ "$write_api_key" = "$read_api_key" ]; then
        echo 'Qdrant read and write API keys must differ' >&2
        exit 1
    fi
    export QDRANT__SERVICE__READ_ONLY_API_KEY="$read_api_key"
else
    unset QDRANT__SERVICE__READ_ONLY_API_KEY 2>/dev/null || true
fi

export QDRANT__SERVICE__API_KEY="$write_api_key"
export QDRANT__SERVICE__HTTP_PORT="${QDRANT__SERVICE__HTTP_PORT:-${PORT:-6333}}"
export QDRANT__STORAGE__STORAGE_PATH="${QDRANT__STORAGE__STORAGE_PATH:-${storage_root}/data}"
export QDRANT__STORAGE__SNAPSHOTS_PATH="${QDRANT__STORAGE__SNAPSHOTS_PATH:-${storage_root}/snapshots}"
export QDRANT__TELEMETRY_DISABLED="${QDRANT__TELEMETRY_DISABLED:-true}"
export QDRANT_COLLECTION="${QDRANT_COLLECTION:-memex_search_v1}"

mkdir -p "$QDRANT__STORAGE__STORAGE_PATH" "$QDRANT__STORAGE__SNAPSHOTS_PATH"
if [ ! -w "$QDRANT__STORAGE__STORAGE_PATH" ] || [ ! -w "$QDRANT__STORAGE__SNAPSHOTS_PATH" ]; then
    echo "Qdrant storage paths under ${storage_root} must be writable" >&2
    exit 1
fi

# Keep Qdrant as PID 1. Monitoring runs independently and never blocks startup.
if [ "${QDRANT_DISABLE_STORAGE_MONITOR:-false}" != 'true' ]; then
    (
        set +e
        while :; do
            if filesystem_usage=$(LC_ALL=C df -Pk "$storage_root" 2>/dev/null); then
                printf '%s\n' "$filesystem_usage" | awk '
                    NR == 2 && $2 ~ /^[0-9]+$/ && $3 ~ /^[0-9]+$/ &&
                        $4 ~ /^[0-9]+$/ && $5 ~ /^[0-9]+%$/ {
                        percent = $5 + 0
                        level = percent >= 90 ? "error" : (percent >= 80 ? "warn" : "info")
                        printf "{\"event\":\"qdrant_storage_usage\",\"level\":\"%s\",\"capacity_bytes\":%.0f,\"used_bytes\":%.0f,\"available_bytes\":%.0f,\"used_percent\":%d}\n", level, $2 * 1024, $3 * 1024, $4 * 1024, percent
                        found = 1
                    }
                    END { if (!found) exit 1 }
                ' || echo '{"event":"qdrant_storage_monitor_unavailable","level":"warn"}'
            else
                echo '{"event":"qdrant_storage_monitor_unavailable","level":"warn"}'
            fi
            sleep 60 || exit 0
        done
    ) &
fi

if [ "$#" -gt 0 ]; then
    exec "${QDRANT_BIN:-/qdrant/qdrant}" "$@"
fi
exec "${QDRANT_BIN:-/qdrant/qdrant}"
