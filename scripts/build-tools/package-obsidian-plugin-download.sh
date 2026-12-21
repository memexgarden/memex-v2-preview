#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE_DIR="dist/client/obsidian"
RELEASE_DIR="$ROOT_DIR/dist/release/obsidian"
STAGING_ROOT="$ROOT_DIR/build/client/obsidian/staging"
ARCHIVE_ROOT_DIR_NAME="memex-obsidian"
OUTPUT_ZIP_NAME="$(cd "$ROOT_DIR" && node --input-type=module -e "import { getObsidianPluginDownloadFileName } from './scripts/build-tools/release-version.mjs'; process.stdout.write(getObsidianPluginDownloadFileName());")"
OUTPUT_ZIP="$RELEASE_DIR/$OUTPUT_ZIP_NAME"

if ! command -v zip >/dev/null 2>&1; then
    echo "zip is required to build the plugin artifact. Install zip and retry."
    exit 1
fi

cd "$ROOT_DIR"
pnpm --filter client run build:obsidian

rm -rf "$RELEASE_DIR" "$STAGING_ROOT"
mkdir -p "$RELEASE_DIR"
STAGING_DIR="$STAGING_ROOT/$ARCHIVE_ROOT_DIR_NAME"
mkdir -p "$STAGING_DIR"

cp -R "$ROOT_DIR/$SOURCE_DIR"/. "$STAGING_DIR"/

cd "$STAGING_ROOT"
zip -r "$OUTPUT_ZIP" "$ARCHIVE_ROOT_DIR_NAME" -x "*.DS_Store" "*.git*"
