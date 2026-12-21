#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE_DIR="client/touchpoints/agent-plugins/claude"
ARCHIVE_ROOT="memex-claude"
OUTPUT_DIR="$ROOT_DIR/dist/client/agent-plugins/claude"
STAGING_DIR="$OUTPUT_DIR"
RELEASE_DIR="$ROOT_DIR/dist/release/agent-plugins"
OUTPUT_ZIP_NAME="$(cd "$ROOT_DIR" && node --input-type=module -e "import { getClaudePluginDownloadFileName } from './scripts/build-tools/release-version.mjs'; process.stdout.write(getClaudePluginDownloadFileName());")"
OUTPUT_ZIP="$RELEASE_DIR/$OUTPUT_ZIP_NAME"
TARGET="${MEMEX_PLUGIN_TARGET:-production}"

case "$TARGET" in
    production|prod)
        MCP_URL="https://memex.garden/api/mcp"
        ;;
    local|development|dev)
        MCP_URL="http://localhost:8787/mcp"
        ;;
    *)
        echo "Unsupported MEMEX_PLUGIN_TARGET '$TARGET'. Use production or local."
        exit 1
        ;;
esac

if ! command -v zip >/dev/null 2>&1; then
    echo "zip is required to build the plugin artifact. Install zip and retry."
    exit 1
fi

rm -rf "$OUTPUT_DIR"
rm -f "$OUTPUT_ZIP"
mkdir -p "$RELEASE_DIR" "$STAGING_DIR"
cp -R "$ROOT_DIR/$SOURCE_DIR" "$STAGING_DIR/$ARCHIVE_ROOT"

MCP_URL="$MCP_URL" SOURCE_DIR="$ARCHIVE_ROOT" STAGING_DIR="$STAGING_DIR" node --input-type=module <<'NODE'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const stagingDir = process.env.STAGING_DIR
const sourceDir = process.env.SOURCE_DIR
const mcpUrl = process.env.MCP_URL
const pluginDir = path.join(stagingDir, sourceDir)

const mcpPath = path.join(pluginDir, '.mcp.json')
const mcpConfig = JSON.parse(readFileSync(mcpPath, 'utf8'))
const servers = Object.entries(mcpConfig.mcpServers)
if (servers.length !== 1 || servers[0][0] !== 'memex' || servers[0][1].type !== 'http'
    || Object.keys(servers[0][1]).some((key) => !['type', 'url'].includes(key))) {
    throw new Error('Claude downloads must use only hosted Memex MCP with native OAuth')
}
for (const localRuntime of ['hooks', 'mcp', 'scripts', 'monitors', 'package.json']) {
    if (existsSync(path.join(pluginDir, localRuntime))) {
        throw new Error(`Claude downloads must not include a local runtime: ${localRuntime}`)
    }
}
mcpConfig.mcpServers.memex.url = mcpUrl
writeFileSync(mcpPath, `${JSON.stringify(mcpConfig, null, 4)}\n`)

const readmePath = path.join(pluginDir, 'README.md')
const updatedReadme = readFileSync(readmePath, 'utf8')
    .replaceAll('https://memex.garden/api/mcp', mcpUrl)
    .replaceAll('http://localhost:54321/api/v1/functions/mcp-server', mcpUrl)
    .replaceAll('http://localhost:8787/mcp', mcpUrl)
writeFileSync(readmePath, updatedReadme)
NODE

cd "$STAGING_DIR"
zip -r "$OUTPUT_ZIP" "$ARCHIVE_ROOT" -x "*.DS_Store" "*.git*"

echo "Built $OUTPUT_ZIP with MCP URL $MCP_URL"
