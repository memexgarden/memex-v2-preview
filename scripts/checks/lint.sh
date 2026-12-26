#!/usr/bin/env bash
set -e
shared=(node scripts/checks/run-shared-check.mjs --no-confirm)
oxlint=(node lint/run-oxlint.ts)
if [[ "$1" == files ]]; then
    shift
    "${shared[@]}" --merge-lint-files lint-files "${oxlint[@]}" --no-error-on-unmatched-pattern -- "$@"
    pnpm run check:ui "$@"
elif [[ "$1" == ci-client ]]; then
    shift
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint-ci-client "${oxlint[@]}" client "$@"
elif [[ "$1" == ci-workspace ]]; then
    shift
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint-ci-workspace "${oxlint[@]}" server common scripts testing .agents/hooks lint "$@"
    pnpm run check:ui
elif [[ -n "$CI" && "$MEMEX_SKIP_LINT_IN_FAST_CHECKS" == "1" && $# -eq 0 ]]; then
    echo "Lint runs in parallel CI jobs (ci-client and ci-workspace); skipping here."
    exit 0
elif [[ -z "$CI" && $# -eq 0 ]]; then
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint-changed node scripts/checks/lint-changed.ts
    pnpm run check:ui
else
    # CI, `pnpm run lint all`, or options for oxlint.
    [[ "$1" != all ]] || shift
    NODE_OPTIONS=--max-old-space-size=8192 "${shared[@]}" lint "${oxlint[@]}" server client common scripts testing .agents/hooks lint "$@"
    pnpm run check:ui
fi
