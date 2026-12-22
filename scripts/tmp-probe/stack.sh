#!/bin/bash
set -euo pipefail
brew install libpq >/dev/null 2>&1
echo "$(brew --prefix libpq)/bin" >> "$GITHUB_PATH"
export PATH="$(brew --prefix libpq)/bin:$PATH"
mkdir -p .cache/native-backend/programs ".cache/e2e/$E2E_NS"
chmod 700 ".cache/e2e/$E2E_NS"
keys=".cache/e2e/$E2E_NS/provider-keys.env"
: > "$keys"; chmod 600 "$keys"
printf 'OPENROUTER_API_KEY=%s\n' "$E2E_OPENROUTER_API_KEY" >> "$keys"
[ -z "${E2E_STRIPE_SECRET_KEY:-}" ] || printf 'STRIPE_SECRET_KEY=%s\n' "$E2E_STRIPE_SECRET_KEY" >> "$keys"
pnpm run e2e:ns up "$E2E_NS" --port-offset "$E2E_PORT_OFFSET" --no-seed --no-optional
