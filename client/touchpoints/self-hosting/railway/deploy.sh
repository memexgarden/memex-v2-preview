#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

cd "$script_dir"
pnpm install --frozen-lockfile --prod --ignore-workspace
services_json=$(pnpm dlx @railway/cli@latest service list --json)
printf '%s' "$services_json" | node preflight.mjs
pnpm dlx @railway/cli@latest config plan --file railway.ts
pnpm dlx @railway/cli@latest config apply --file railway.ts --yes
