#!/usr/bin/env bash
set -euo pipefail

# Run from the repository root after building both halves of the self-hosted release.
archive=${1:?Pass an absolute path for the release tar.gz}
[[ "$archive" = /* ]]
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp server/services/railway/memex-front/{Dockerfile,railway.json} "$stage/"
rsync -aR --exclude=node_modules --exclude='.env*' --exclude='*.map' --exclude='*.test.*' --exclude='*.spec.*' --exclude=__tests__ \
    package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json patches config common \
    client/package.json client/touchpoints/{mobile,sdk}/package.json \
    server/{package.json,tsconfig.json,src,database,scripts/database,scripts/dev/seed-landing-demo-search.ts,functions/functions.json} \
    server/services/cloudflare/{edge-router,web-static-assets}/package.json \
    server/services/railway/{memex-front,auth,storage-gateway,provider-runtime/package.json,rest-gateway,qdrant,realtime} \
    scripts/dev/{local-functions-env,local-web-origin}.mjs dist/server/self-hosted "$stage/"
cp -R dist/server/self-hosted/launcher "$stage/server/launcher"
# Object keys have no extension. Give Caddy the media type without a running image worker.
images=server/database/seed/object-storage/images/images
while IFS= read -r -d '' file; do
    case "$(file -b --mime-type "$file")" in
        image/jpeg) ext=jpg ;;
        image/png) ext=png ;;
        image/webp) ext=webp ;;
        image/vnd.microsoft.icon|image/x-icon) ext=ico ;;
        *) echo "Unsupported demo image: $file" >&2; exit 1 ;;
    esac
    target="$stage/preview-images/${file#"$images/"}.$ext"
    mkdir -p "$(dirname "$target")"
    cp "$file" "$target"
done < <(find "$images" -type f -print0)
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$stage" .
