#!/usr/bin/env bash
set -e
shared=(node scripts/checks/run-shared-check.mjs --no-confirm)
oxlint=(node lint/run-oxlint.ts)
if [[ "$1" == files ]]; then
    shift
    "${shared[@]}" --merge-lint-files lint-files "${oxlint[@]}" --no-error-on-unmatched-pattern -- "$@"
    pnpm run check:ui "$@"
else
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint "${oxlint[@]}" server client common scripts testing .agents/hooks lint "$@"
    pnpm run check:ui
fi
