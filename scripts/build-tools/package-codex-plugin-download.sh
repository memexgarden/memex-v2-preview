#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE_DIR="client/touchpoints/agent-plugins/codex"
OUTPUT_ZIP_NAME="$(cd "$ROOT_DIR" && node --input-type=module -e "import { getCodexPluginDownloadFileName } from './scripts/build-tools/release-version.mjs'; process.stdout.write(getCodexPluginDownloadFileName());")"
TARGET="${MEMEX_PLUGIN_TARGET:-production}"
PLUGIN_DIR="memex-codex"
ARTIFACT_DIRECTORY="codex"

case "$TARGET" in
    production|prod)
        MCP_URL="https://memex.garden/api/mcp"
        ;;
    local|development|dev)
        MCP_URL="http://localhost:8788/mcp"
        PLUGIN_DIR="memex-dev"
        ARTIFACT_DIRECTORY="codex-dev"
        OUTPUT_ZIP_NAME="memex-dev.zip"
        ;;
    development-production|dev-production)
        MCP_URL="https://memex.garden/api/mcp"
        PLUGIN_DIR="memex-dev"
        ARTIFACT_DIRECTORY="codex-dev"
        OUTPUT_ZIP_NAME="memex-dev.zip"
        ;;
    *)
        echo "Unsupported MEMEX_PLUGIN_TARGET '$TARGET'. Use production, local, or dev-production."
        exit 1
        ;;
esac

OUTPUT_DIR="$ROOT_DIR/dist/client/agent-plugins/$ARTIFACT_DIRECTORY"
STAGING_DIR="$OUTPUT_DIR"
RELEASE_DIR="$ROOT_DIR/dist/release/agent-plugins"
OUTPUT_ZIP="$RELEASE_DIR/$OUTPUT_ZIP_NAME"

if ! command -v zip >/dev/null 2>&1; then
    echo "zip is required to build the plugin artifact. Install zip and retry."
    exit 1
fi

rm -rf "$OUTPUT_DIR"
rm -f "$OUTPUT_ZIP"
mkdir -p "$RELEASE_DIR" "$STAGING_DIR/.agents/plugins"

cp "$ROOT_DIR/.agents/plugins/marketplace.json" "$STAGING_DIR/.agents/plugins/marketplace.json"
cp -R "$ROOT_DIR/$SOURCE_DIR" "$STAGING_DIR/$PLUGIN_DIR"

MCP_URL="$MCP_URL" PLUGIN_DIR="$PLUGIN_DIR" STAGING_DIR="$STAGING_DIR" node --input-type=module <<'NODE'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const stagingDir = process.env.STAGING_DIR
const sourceDir = process.env.PLUGIN_DIR
const mcpUrl = process.env.MCP_URL
const pluginDir = path.join(stagingDir, sourceDir)
const isDev = sourceDir === 'memex-dev'
const usesProductionBackend = mcpUrl === 'https://memex.garden/api/mcp'

const mcpPath = path.join(pluginDir, '.mcp.json')
const mcpConfig = JSON.parse(readFileSync(mcpPath, 'utf8'))
mcpConfig.mcpServers.memex.url = mcpUrl
if (isDev) {
    mcpConfig.mcpServers['memex-dev'] = mcpConfig.mcpServers.memex
    delete mcpConfig.mcpServers.memex

    const manifestPath = path.join(pluginDir, '.codex-plugin', 'plugin.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.name = 'memex-dev'
    manifest.version += `-dev.${Date.now()}`
    manifest.description = `Development build. ${manifest.description}`
    manifest.interface.displayName = 'Memex Dev'
    manifest.interface.shortDescription = usesProductionBackend
        ? 'Use Memex Dev with your production Memex library.'
        : 'Use your local Memex development app and library.'
    manifest.interface.longDescription = usesProductionBackend
        ? 'Development plugin connected to the production Memex backend.'
        : 'Development build connected to local Memex services.'
    manifest.interface.websiteURL = usesProductionBackend ? 'https://memex.garden' : 'http://localhost:3002'
    manifest.interface.brandColor = '#F59E0B'
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`)

    const marketplacePath = path.join(stagingDir, '.agents', 'plugins', 'marketplace.json')
    const marketplace = JSON.parse(readFileSync(marketplacePath, 'utf8'))
    const entry = marketplace.plugins.find((plugin) => plugin.name === 'memex')
    marketplace.name = 'memex-dev-plugins'
    marketplace.interface.displayName = 'Memex Development'
    marketplace.plugins = [{ ...entry, name: 'memex-dev', source: { source: 'local', path: './memex-dev' } }]
    writeFileSync(marketplacePath, `${JSON.stringify(marketplace, null, 4)}\n`)


} else {
    // The monorepo marketplace points at the source folder; the package keeps the plugin at ./memex-codex.
    const marketplacePath = path.join(stagingDir, '.agents', 'plugins', 'marketplace.json')
    const marketplace = JSON.parse(readFileSync(marketplacePath, 'utf8'))
    const entry = marketplace.plugins.find((plugin) => plugin.name === 'memex')
    entry.source = { ...entry.source, path: `./${sourceDir}` }
    writeFileSync(marketplacePath, `${JSON.stringify(marketplace, null, 4)}\n`)
}
writeFileSync(mcpPath, `${JSON.stringify(mcpConfig, null, 4)}\n`)

const replacements = [
    path.join(pluginDir, 'README.md'),
    ...readdirSync(path.join(pluginDir, 'skills')).map((skill) => path.join(pluginDir, 'skills', skill, 'SKILL.md')),
]

for (const filePath of replacements) {
    let updated = readFileSync(filePath, 'utf8')
        .replaceAll('https://memex.garden/api/mcp', mcpUrl)
        .replaceAll('http://localhost:54321/api/v1/functions/mcp-server', mcpUrl)
        .replaceAll('http://localhost:8787/mcp', mcpUrl)
    if (isDev) {
        updated = updated
            .replaceAll('`memex`', '`memex-dev`')
            .replaceAll('codex mcp login memex', 'codex mcp login memex-dev')
            .replaceAll('/memex:', '/memex-dev:')
    }
    writeFileSync(filePath, updated)
}
NODE

cd "$STAGING_DIR"
zip -r \
    "$OUTPUT_ZIP" \
    .agents/plugins/marketplace.json \
    "$PLUGIN_DIR" \
    -x "*.DS_Store" "*.git*"

echo "Built $OUTPUT_ZIP with MCP URL $MCP_URL"
