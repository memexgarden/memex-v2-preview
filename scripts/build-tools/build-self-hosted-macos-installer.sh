#!/bin/sh
set -eu

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
bundle_dir=${MEMEX_SELF_HOSTED_BUNDLE_DIR:?Set MEMEX_SELF_HOSTED_BUNDLE_DIR}
output_dir=${MEMEX_MACOS_INSTALLER_OUT:-"$repo_root/dist/release/self-hosting/macos"}
version=$(sed -n 's/^MEMEX_SERVER_VERSION=//p' "$bundle_dir/release.env")
[ -n "$version" ] || { echo "Bundle version is missing" >&2; exit 1; }
build_version=$(printf '%s' "$version" | tr -d '.')
app="$output_dir/Memex Self-Hosted.app"

rm -rf "$output_dir"
mkdir -p "$frontend/Contents/MacOS" "$frontend/Contents/Resources"
sed \
    -e "s/MEMEX_VERSION/$version/g" \
    -e "s/MEMEX_BUILD_VERSION/$build_version/g" \
    "$repo_root/client/touchpoints/self-hosting/installers/macos/Info.plist" \
    >"$frontend/Contents/Info.plist"
cp -R "$bundle_dir" "$frontend/Contents/Resources/bundle"

sdk=$(xcrun --sdk macosx --show-sdk-path)
swiftc -parse-as-library -O \
    -target arm64-apple-macos13.0 -sdk "$sdk" \
    -framework SwiftUI -framework AppKit \
    "$repo_root/client/touchpoints/self-hosting/installers/macos/Launcher.swift" \
    -o "$output_dir/launcher-arm64"
swiftc -parse-as-library -O \
    -target x86_64-apple-macos13.0 -sdk "$sdk" \
    -framework SwiftUI -framework AppKit \
    "$repo_root/client/touchpoints/self-hosting/installers/macos/Launcher.swift" \
    -o "$output_dir/launcher-x86_64"
lipo -create "$output_dir/launcher-arm64" "$output_dir/launcher-x86_64" \
    -output "$frontend/Contents/MacOS/Memex Self-Hosted"
rm "$output_dir/launcher-arm64" "$output_dir/launcher-x86_64"

if [ -n "${MEMEX_APPLE_APPLICATION_IDENTITY:-}" ]; then
    codesign --force --options runtime --timestamp --deep \
        --sign "$MEMEX_APPLE_APPLICATION_IDENTITY" "$app"
else
    codesign --force --deep --sign - "$app"
fi

package="$output_dir/Memex-Self-Hosted-$version.pkg"
if [ -n "${MEMEX_APPLE_INSTALLER_IDENTITY:-}" ]; then
    productbuild --component "$app" /Applications \
        --sign "$MEMEX_APPLE_INSTALLER_IDENTITY" "$package"
else
    productbuild --component "$app" /Applications "$package"
fi

if [ -n "${MEMEX_APPLE_NOTARY_PROFILE:-}" ]; then
    xcrun notarytool submit "$package" \
        --keychain-profile "$MEMEX_APPLE_NOTARY_PROFILE" --wait
    xcrun stapler staple "$package"
fi

echo "macOS installer: $package"
