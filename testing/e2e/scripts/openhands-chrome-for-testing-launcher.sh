#!/usr/bin/env bash
set -euo pipefail

: "${UI_E2E_CHROME_FOR_TESTING:?Chrome for Testing executable is required}"
: "${UI_E2E_CHROME_LAUNCH_LOG:?Chrome launch log path is required}"

mkdir -p "$(dirname "$UI_E2E_CHROME_LAUNCH_LOG")"
printf 'Launching Chrome for Testing: %q ' "$UI_E2E_CHROME_FOR_TESTING" "$@" \
    >> "$UI_E2E_CHROME_LAUNCH_LOG"
printf '\n' >> "$UI_E2E_CHROME_LAUNCH_LOG"

exec "$UI_E2E_CHROME_FOR_TESTING" "$@" \
    >> "$UI_E2E_CHROME_LAUNCH_LOG" \
    2>&1
