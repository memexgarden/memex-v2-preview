#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET="${MEMEX_PLUGIN_TARGET:-production}"

cd "$ROOT_DIR"
pnpm run sync:release-version
pnpm run sync:agent-plugins

MEMEX_PLUGIN_TARGET="$TARGET" bash scripts/build-tools/package-agent-plugin-download.sh
MEMEX_PLUGIN_TARGET="$TARGET" bash scripts/build-tools/package-claude-plugin-download.sh
MEMEX_PLUGIN_TARGET="$TARGET" bash scripts/build-tools/package-chatgpt-plugin-download.sh
MEMEX_PLUGIN_TARGET="$TARGET" MEMEX_AGENT_ADAPTER_ID=grok-build \
    bash scripts/build-tools/package-agent-adapter-download.sh
MEMEX_PLUGIN_TARGET="$TARGET" MEMEX_AGENT_ADAPTER_ID=grok-bot \
    bash scripts/build-tools/package-agent-adapter-download.sh
