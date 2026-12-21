#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE_DIR="client/touchpoints/agent-plugins/source"
ARCHIVE_ROOT="memex-agent-plugin"
OUTPUT_DIR="$ROOT_DIR/dist/client/agent-plugins/source"
STAGING_DIR="$OUTPUT_DIR/$ARCHIVE_ROOT"
RELEASE_DIR="$ROOT_DIR/dist/release/agent-plugins"
OUTPUT_ZIP="$RELEASE_DIR/memex-agent-plugin.zip"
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
mkdir -p "$RELEASE_DIR" "$STAGING_DIR/mcp" "$STAGING_DIR/skills"

cp "$ROOT_DIR/$SOURCE_DIR/README.md" "$STAGING_DIR/README.md"
cp "$ROOT_DIR/$SOURCE_DIR/.mcp.json" "$STAGING_DIR/.mcp.json"
cp "$ROOT_DIR/$SOURCE_DIR/mcp/memex.json" "$STAGING_DIR/mcp/memex.json"
cp -R "$ROOT_DIR/$SOURCE_DIR/skills/memex-agent-skill" "$STAGING_DIR/skills/memex-agent-skill"

MCP_URL="$MCP_URL" STAGING_DIR="$STAGING_DIR" node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const stagingDir = process.env.STAGING_DIR
const mcpUrl = process.env.MCP_URL
const mcpPath = path.join(stagingDir, '.mcp.json')
const serverPath = path.join(stagingDir, 'mcp', 'memex.json')

const mcpConfig = JSON.parse(readFileSync(mcpPath, 'utf8'))
mcpConfig.mcpServers.memex.url = mcpUrl
writeFileSync(mcpPath, `${JSON.stringify(mcpConfig, null, 4)}\n`)

const serverConfig = JSON.parse(readFileSync(serverPath, 'utf8'))
serverConfig.url = mcpUrl
writeFileSync(serverPath, `${JSON.stringify(serverConfig, null, 4)}\n`)

for (const relativePath of [
    'README.md',
    path.join('skills', 'memex-agent-skill', 'SKILL.md'),
]) {
    const filePath = path.join(stagingDir, relativePath)
    const updated = readFileSync(filePath, 'utf8')
        .replaceAll('https://memex.garden/api/mcp', mcpUrl)
        .replaceAll('http://localhost:8787/mcp', mcpUrl)
    writeFileSync(filePath, updated)
}
NODE

cd "$OUTPUT_DIR"
zip -r "$OUTPUT_ZIP" "$ARCHIVE_ROOT" -x "*.DS_Store" "*.git*"

echo "Built $OUTPUT_ZIP with MCP URL $MCP_URL"
