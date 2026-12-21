#!/bin/bash
set -e

# Ensure we are in the root directory
cd "$(dirname "$0")/../.."

# Builds write to dist/client/<touchpoint>. This script copies the results into
# dist/release/<touchpoint> as the packaged artefacts.
echo "Cleaning up packaged web and extension artefacts..."
rm -rf dist/release/web dist/release/extension/unpacked
mkdir -p dist/release

# 1. Build and copy Web (Website, Web App, Auth)
echo "------------------------------------------"
echo "Building Web Platform..."
pnpm --filter client run build:web
mkdir -p dist/release/web
cp -r dist/client/web/. dist/release/web/
echo "Web Platform packaged."

# 2. Build Extension
echo "------------------------------------------"
echo "Building Extension..."
pnpm --filter client run build:ext
mkdir -p dist/release/extension/unpacked
cp -r dist/client/extension/. dist/release/extension/unpacked/
echo "Extension packaged."

echo "------------------------------------------"
echo "All targets packaged successfully into the 'dist/release' directory!"
ls -F dist/release/
