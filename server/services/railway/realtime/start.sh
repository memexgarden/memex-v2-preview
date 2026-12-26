#!/bin/sh
set -eu

# Normalize hosted and self-hosted Compose environment variable names so the same
# combined Realtime + Caddy image works identically in hosted Railway, self-hosted
# Docker Compose, and self-hosted Railway deployments.
PORT="${PORT:-8080}"
REALTIME_INTERNAL_PORT="${REALTIME_INTERNAL_PORT:-4000}"
REALTIME_ENABLE_CADDY="${REALTIME_ENABLE_CADDY:-true}"
SELF_HOST_TENANT_NAME="${SELF_HOST_TENANT_NAME:-realtime-dev}"
DB_HOST="${DB_HOST:-${POSTGRES_HOST:-}}"
DB_PORT="${DB_PORT:-${POSTGRES_PORT:-5432}}"
DB_NAME="${DB_NAME:-${POSTGRES_DB:-}}"
DB_USER="${DB_USER:-}"
DB_PASSWORD="${DB_PASSWORD:-}"
DB_ENC_KEY="${DB_ENC_KEY:-${REALTIME_DB_ENC_KEY:-}}"
DB_AFTER_CONNECT_QUERY="${DB_AFTER_CONNECT_QUERY:-SET search_path TO _realtime}"
: "${API_JWT_JWKS:?Set API_JWT_JWKS to the user verification keys}"
SECRET_KEY_BASE="${SECRET_KEY_BASE:-}"
POD_IP="${POD_IP:-127.0.0.1}"
ERL_AFLAGS="${ERL_AFLAGS:--proto_dist inet_tcp}"
REALTIME_IP_VERSION="${REALTIME_IP_VERSION:-ipv4}"
APP_NAME="${APP_NAME:-realtime}"
SEED_SELF_HOST=true
RUN_JANITOR="${RUN_JANITOR:-true}"
DISABLE_HEALTHCHECK_LOGGING="${DISABLE_HEALTHCHECK_LOGGING:-true}"

# Accept MEMEX_ANON_KEY as an alias for ANON_KEY (JWT) or MEMEX_PUBLISHABLE_KEY (mx_publishable_*).
if [ -z "${MEMEX_PUBLISHABLE_KEY:-}" ]; then
    case "${MEMEX_ANON_KEY:-}" in
        mx_publishable_*)
            MEMEX_PUBLISHABLE_KEY="$MEMEX_ANON_KEY"
            ;;
    esac
fi
ANON_KEY="${ANON_KEY:-${MEMEX_ANON_KEY:-}}"
if [ "$DB_USER" != memex_realtime ]; then
    echo 'Realtime requires the provisioned memex_realtime login' >&2
    exit 1
fi

# Fail before the upstream entrypoint attempts its database migrations or seed.
: "${DB_HOST:?Set DB_HOST to the prepared Realtime database host}"
: "${DB_NAME:?Set DB_NAME}"
: "${DB_USER:?Set DB_USER}"
: "${DB_PASSWORD:?Set DB_PASSWORD}"
: "${DB_ENC_KEY:?Set DB_ENC_KEY}"
: "${API_JWT_SECRET:?Set API_JWT_SECRET}"
: "${SECRET_KEY_BASE:?Set SECRET_KEY_BASE}"
: "${ANON_KEY:?Set ANON_KEY to the signed anonymous project JWT}"

CADDY_BIN="${CADDY_BIN:-caddy}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
REALTIME_BIN="${REALTIME_BIN:-/app/bin/realtime}"
REALTIME_SERVER_BIN="${REALTIME_SERVER_BIN:-/app/bin/server}"
REALTIME_RUN_SCRIPT="${REALTIME_RUN_SCRIPT:-/app/run.sh}"
REALTIME_PREPARE_BIN="${REALTIME_PREPARE_BIN:-}"
NODE_BIN="${NODE_BIN:-node}"

check_project_key() {
    _key_name="$1"
    _key_value="$2"
    _role="$3"
    if command -v jq >/dev/null 2>&1; then
        if ! printf '%s\n' "$_key_value" | jq -Re --arg role "$_role" '
            split(".") | select(length == 3 and all(.[]; length > 0)) | .[1]
            | gsub("-"; "+") | gsub("_"; "/") | @base64d | fromjson | .role == $role
        ' >/dev/null 2>&1; then
            echo "$_key_name must be a signed project JWT with role $_role" >&2
            exit 1
        fi
    elif command -v "$NODE_BIN" >/dev/null 2>&1; then
        if ! "$NODE_BIN" -e '
            const [token, role] = process.argv.slice(1);
            const parts = token.split(".");
            if (parts.length !== 3 || parts.some((p) => !p)) process.exit(1);
            const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
            process.exit(payload.role === role ? 0 : 1);
        ' "$_key_value" "$_role" >/dev/null 2>&1; then
            echo "$_key_name must be a signed project JWT with role $_role" >&2
            exit 1
        fi
    else
        echo "Neither jq nor node is available to validate $_key_name" >&2
        exit 1
    fi
}

check_project_key ANON_KEY "$ANON_KEY" anon
check_project_key MEMEX_REALTIME_ANON_KEY "${MEMEX_REALTIME_ANON_KEY:?Missing Realtime anonymous token}" anon
case "$REALTIME_ENABLE_CADDY" in
    true|false) ;;
    *)
        echo 'REALTIME_ENABLE_CADDY must be true or false' >&2
        exit 1
        ;;
esac
if [ "$REALTIME_ENABLE_CADDY" = "true" ] && [ "$REALTIME_INTERNAL_PORT" = "$PORT" ]; then
    echo 'PORT and REALTIME_INTERNAL_PORT must differ' >&2
    exit 1
fi
case "$SELF_HOST_TENANT_NAME" in
    *[!abcdefghijklmnopqrstuvwxyz0123456789-]*|''|-*|*-)
        echo 'SELF_HOST_TENANT_NAME must be a single DNS label' >&2
        exit 1
        ;;
esac

# Clamp RLIMIT_NOFILE to the container's hard limit so upstream /app/run.sh
# never fails ulimit -Sn on hosts with lower fd caps.
if [ -n "${RLIMIT_NOFILE:-}" ]; then
    _hard_nofile="$(ulimit -Hn 2>/dev/null || true)"
    case "$_hard_nofile" in
        ''|*[!0-9]*) ;;
        *)
            case "$RLIMIT_NOFILE" in
                ''|*[!0-9]*) ;;
                *)
                    if [ "$RLIMIT_NOFILE" -gt "$_hard_nofile" ]; then
                        RLIMIT_NOFILE="$_hard_nofile"
                    fi
                    ;;
            esac
            ;;
    esac
    export RLIMIT_NOFILE
fi

: "${METRICS_JWT_SECRET:?Set the Realtime metrics key}"

export PORT \
    REALTIME_INTERNAL_PORT \
    SELF_HOST_TENANT_NAME \
    DB_HOST \
    DB_PORT \
    DB_NAME \
    DB_USER \
    DB_PASSWORD \
    DB_ENC_KEY \
    DB_AFTER_CONNECT_QUERY \
    API_JWT_SECRET \
    METRICS_JWT_SECRET \
    SECRET_KEY_BASE \
    ANON_KEY \
    POD_IP \
    ERL_AFLAGS \
    REALTIME_IP_VERSION \
    APP_NAME \
    SEED_SELF_HOST \
    RUN_JANITOR \
    DISABLE_HEALTHCHECK_LOGGING
if [ -n "${MEMEX_PUBLISHABLE_KEY:-}" ]; then
    export MEMEX_PUBLISHABLE_KEY
fi

# Validate the public gateway before starting the release and touching Postgres.
if [ "$REALTIME_ENABLE_CADDY" = "true" ]; then
    "$CADDY_BIN" validate --config "$CADDYFILE" --adapter caddyfile
fi

# Schema bootstrap is installer-only. Reseed with the restricted database
# login so persisted tenant connection settings never retain an old password.
# The seed also starts a web server. Port 0 gives it a free port, so that a
# readiness probe on the real port never reaches it.
if [ -n "$REALTIME_PREPARE_BIN" ]; then
    PORT=0 "$REALTIME_BIN" eval 'Realtime.Release.seeds(Realtime.Repo)'
fi

# When fronted by the shared API gateway (local and self-hosted native launcher),
# run Realtime directly without launching a second Caddy process.
if [ "$REALTIME_ENABLE_CADDY" != "true" ]; then
    if [ -n "$REALTIME_RUN_SCRIPT" ] && [ -x "$REALTIME_RUN_SCRIPT" ]; then
        PORT="$REALTIME_INTERNAL_PORT" exec "$REALTIME_RUN_SCRIPT" "$REALTIME_SERVER_BIN"
    else
        PORT="$REALTIME_INTERNAL_PORT" exec "$REALTIME_SERVER_BIN"
    fi
fi

main_pid=$$
realtime_pid=""
gateway_pid=""
cleanup() {
    [ -n "$realtime_pid" ] && kill "$realtime_pid" 2>/dev/null || true
    [ -n "$gateway_pid" ] && kill "$gateway_pid" 2>/dev/null || true
    [ -n "$realtime_pid" ] && wait "$realtime_pid" 2>/dev/null || true
    [ -n "$gateway_pid" ] && wait "$gateway_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 0' TERM INT
trap 'exit 1' USR1

(
    if [ -n "$REALTIME_RUN_SCRIPT" ] && [ -x "$REALTIME_RUN_SCRIPT" ]; then
        PORT="$REALTIME_INTERNAL_PORT" "$REALTIME_RUN_SCRIPT" "$REALTIME_SERVER_BIN" &
    else
        PORT="$REALTIME_INTERNAL_PORT" "$REALTIME_SERVER_BIN" &
    fi
    child=$!
    trap 'kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; exit 0' TERM INT
    wait "$child" || true
    kill -USR1 "$main_pid" 2>/dev/null || true
) &
realtime_pid=$!

(
    "$CADDY_BIN" run --config "$CADDYFILE" --adapter caddyfile &
    child=$!
    trap 'kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; exit 0' TERM INT
    wait "$child" || true
    kill -USR1 "$main_pid" 2>/dev/null || true
) &
gateway_pid=$!

wait
exit 1
