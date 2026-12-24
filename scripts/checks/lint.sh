#!/usr/bin/env bash
set -e
shared=(node scripts/checks/run-shared-check.mjs --no-confirm)
oxlint=(node lint/run-oxlint.ts)
if [[ "$1" == files ]]; then
    shift
    "${shared[@]}" --merge-lint-files lint-files "${oxlint[@]}" --no-error-on-unmatched-pattern -- "$@"
    pnpm run check:ui "$@"
elif [[ -z "$CI" && $# -eq 0 ]]; then
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint-changed node scripts/checks/lint-changed.ts
    pnpm run check:ui
else
    # CI, `pnpm run lint all`, or options for oxlint.
    [[ "$1" != all ]] || shift
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint "${oxlint[@]}" server client common scripts testing .agents/hooks lint "$@"
    pnpm run check:ui
fi
