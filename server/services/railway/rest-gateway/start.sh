#!/bin/sh
set -eu

# Validates the Memex API gateway environment and starts Caddy.
# Each MEMEX_GATEWAY_<NAME>_UPSTREAM is the host:port of one backend.
config="${MEMEX_GATEWAY_CADDYFILE:-/etc/caddy/Caddyfile}"
if [ ! -f "$config" ]; then
    script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
    config="$script_dir/Caddyfile"
fi
caddy_bin="${CADDY_BIN:-caddy}"

# The storage gateway answers only requests that carry its secret.
: "${MEMEX_STORAGE_GATEWAY_SECRET:?Set MEMEX_STORAGE_GATEWAY_SECRET to the storage gateway secret}"
case "$MEMEX_STORAGE_GATEWAY_SECRET" in
    *[!A-Za-z0-9._~+/=-]*)
        echo 'MEMEX_STORAGE_GATEWAY_SECRET may contain only letters, digits and ._~+/=-' >&2
        exit 1
        ;;
esac

for name in AUTH REST REALTIME STORAGE FUNCTIONS; do
    eval "upstream=\${MEMEX_GATEWAY_${name}_UPSTREAM:-}"
    host=${upstream%:*}
    port=${upstream##*:}
    case "$host" in
        '' | *[!A-Za-z0-9._-]*)
            echo "Set MEMEX_GATEWAY_${name}_UPSTREAM to the host:port of its backend" >&2
            exit 1
            ;;
    esac
    case "$port" in
        '' | *[!0-9]*)
            echo "Set MEMEX_GATEWAY_${name}_UPSTREAM to the host:port of its backend" >&2
            exit 1
            ;;
    esac
done

if [ -n "${MEMEX_SECRET_KEY:-}" ] && \
   [ -n "${MEMEX_PUBLISHABLE_KEY:-}" ] && \
   [ -n "${SERVICE_ROLE_KEY_ASYMMETRIC:-}" ] && \
   [ -n "${ANON_KEY_ASYMMETRIC:-}" ]; then
    echo "Memex gateway: mx_ key translation enabled"
else
    echo "Memex gateway: legacy API key mode (mx_ keys disabled)"
fi

"$caddy_bin" validate --config "$config" --adapter caddyfile
exec "$caddy_bin" run --config "$config" --adapter caddyfile "$@"
