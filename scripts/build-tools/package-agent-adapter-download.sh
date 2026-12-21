#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ADAPTER_ID="${MEMEX_AGENT_ADAPTER_ID:?Set MEMEX_AGENT_ADAPTER_ID to a packageable adapter id.}"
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

METADATA="$(
    cd "$ROOT_DIR"
    MEMEX_AGENT_ADAPTER_ID="$ADAPTER_ID" node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises'

const adapterId = process.env.MEMEX_AGENT_ADAPTER_ID
const config = JSON.parse(
    await readFile('client/touchpoints/agent-plugins/source/adapters.json', 'utf8'),
)
const adapter = config.adapters.find((candidate) => candidate.id === adapterId)

if (adapter == null) {
    throw new Error(`Unknown Memex agent adapter: ${adapterId}`)
}
if (adapter.package == null) {
    throw new Error(`Adapter ${adapterId} does not declare package metadata`)
}

const values = [
    adapter.outputDirectory,
    adapter.package.artifactDirectory,
    adapter.package.archiveRootDirectory,
    adapter.package.archiveName,
]
for (const value of values) {
    const segments = value === adapter.outputDirectory ? value.split('/') : [value]
    if (segments.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === '..')) {
        throw new Error(`Unsafe package path segment for ${adapterId}: ${value}`)
    }
}

process.stdout.write(values.join('|'))
NODE
)"

IFS='|' read -r SOURCE_DIR ARTIFACT_DIRECTORY ARCHIVE_ROOT ARCHIVE_NAME <<< "$METADATA"
OUTPUT_DIR="$ROOT_DIR/dist/client/agent-plugins/$ARTIFACT_DIRECTORY"
STAGING_ROOT="$OUTPUT_DIR"
STAGING_DIR="$STAGING_ROOT/$ARCHIVE_ROOT"
RELEASE_DIR="$ROOT_DIR/dist/release/agent-plugins"
OUTPUT_ZIP="$RELEASE_DIR/$ARCHIVE_NAME"

rm -rf "$OUTPUT_DIR"
rm -f "$OUTPUT_ZIP"
mkdir -p "$RELEASE_DIR" "$STAGING_ROOT"
cp -R "$ROOT_DIR/$SOURCE_DIR" "$STAGING_DIR"

MCP_URL="$MCP_URL" STAGING_DIR="$STAGING_DIR" node --input-type=module <<'NODE'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const stagingDir = process.env.STAGING_DIR
const mcpUrl = process.env.MCP_URL

function walk(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const filePath = path.join(directory, entry.name)
        return entry.isDirectory() ? walk(filePath) : [filePath]
    })
}

for (const filePath of walk(stagingDir)) {
    const relativePath = path.relative(stagingDir, filePath)

    if (relativePath === '.mcp.json') {
        const config = JSON.parse(readFileSync(filePath, 'utf8'))
        if (config.mcpServers?.memex != null) {
            config.mcpServers.memex.url = mcpUrl
            writeFileSync(filePath, `${JSON.stringify(config, null, 4)}\n`)
        }
        continue
    }

    if (relativePath === path.join('mcp', 'memex.json')) {
        const config = JSON.parse(readFileSync(filePath, 'utf8'))
        config.url = mcpUrl
        writeFileSync(filePath, `${JSON.stringify(config, null, 4)}\n`)
        continue
    }

    if (path.basename(filePath) === 'README.md' || path.basename(filePath) === 'SKILL.md') {
        const updated = readFileSync(filePath, 'utf8')
            .replaceAll('https://memex.garden/api/mcp', mcpUrl)
            .replaceAll('http://localhost:8787/mcp', mcpUrl)
        writeFileSync(filePath, updated)
    }
}
NODE

cd "$STAGING_ROOT"
zip -r "$OUTPUT_ZIP" "$ARCHIVE_ROOT" -x "*.DS_Store" "*.git*"

echo "Built $OUTPUT_ZIP with MCP URL $MCP_URL"
