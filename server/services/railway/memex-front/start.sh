#!/bin/sh
set -eu
[ "${MEMEX_LANDING_DEMO:-}" = true ] || exit 1
: "${LANDING_DEMO_PASSWORD:?}" "${MEMEX_PUBLIC_ORIGIN:?}"
# Only the outer proxy should bind Railway's public port.
export FRONT_PORT="${PORT:?}"
# Fresh databases still need the Realtime schema for Memex migrations.
export MEMEX_REALTIME_ENABLED="${MEMEX_REALTIME_ENABLED-false}"
unset PORT RAILWAY_SERVICE_ID
node --input-type=module <<'JS'
import profiles from './server/launcher/performance-profiles.json' with { type: 'json' }
import { execFileSync } from 'node:child_process'
for (const { env, values } of profiles.settings) {
    process.env[env] ??= String(values.eco)
}
execFileSync(process.execPath, [
    'server/launcher/cli.mjs', 'up', '--skip-functions-build', '--no-optional'
], { stdio: 'inherit' })
JS
exec "$(find "$MEMEX_LAUNCHER_CACHE_DIR/caddy" -type f -name caddy -print -quit)" run --config server/services/railway/memex-front/Caddyfile --adapter caddyfile
