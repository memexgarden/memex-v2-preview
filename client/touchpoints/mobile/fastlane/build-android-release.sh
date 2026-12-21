#!/usr/bin/env bash
# Builds and signs the production Android App Bundle (.aab) locally via Gradle
# inside the EAS production env (for EXPO_PUBLIC_* values only; never EAS Build
# cloud), patches the EAS Update channel into AndroidManifest.xml, and verifies
# that the resulting .aab carries the release upload key rather than a debug key.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../../../.." && pwd)
mobile_root="$repo_root/client/touchpoints/mobile"
init_script="$mobile_root/fastlane/android-release-signing.init.gradle"
signing_dir="${RUNNER_TEMP:-/tmp}/android-signing-$$"

cleanup() {
  rm -rf "$signing_dir"
  rm -f "$mobile_root/certs/certificate.pem"
}
trap cleanup EXIT

# Discard any local-backend E2E native files before production prebuild.
rm -rf "$mobile_root/android"

mkdir -p "$signing_dir"
chmod 700 "$signing_dir"

keystore="$signing_dir/upload-keystore.jks"
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$keystore"
chmod 600 "$keystore"

# Store builds trust only updates signed with the matching private key.
: "${EXPO_UPDATES_CODE_SIGNING_CERTIFICATE:?Missing EXPO_UPDATES_CODE_SIGNING_CERTIFICATE}"
mkdir -p "$mobile_root/certs"
printf '%s\n' "$EXPO_UPDATES_CODE_SIGNING_CERTIFICATE" > "$mobile_root/certs/certificate.pem"
chmod 600 "$mobile_root/certs/certificate.pem"

inner_script="$signing_dir/run-gradle.sh"
cat > "$inner_script" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
unset ORG_GRADLE_PROJECT_reactNativeArchitectures
export EXPO_MOBILE_APP_PLATFORM=android
export EAS_BUILD_PLATFORM=android
export NODE_ENV=production
export EXPO_NO_DOTENV=1

pnpm exec expo prebuild --platform android --clean --no-install

node -e '
  const fs = require("node:fs");
  const eas = JSON.parse(fs.readFileSync("eas.json", "utf8"));
  const channel =
    eas.build?.["production-android"]?.channel ??
    eas.build?.production?.channel ??
    "production";
  const manifestPath = "android/app/src/main/AndroidManifest.xml";
  const manifest = fs.readFileSync(manifestPath, "utf8");
  const headerValue = JSON.stringify({ "expo-channel-name": channel })
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;");
  const metaTag =
    "    <meta-data android:name=\"expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY\" android:value=\"" +
    headerValue +
    "\"/>";
  const existing =
    /<meta-data[^>]*android:name="expo\.modules\.updates\.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY"[^>]*\/>/;
  const updated = existing.test(manifest)
    ? manifest.replace(existing, metaTag.trim())
    : manifest.replace("</application>", metaTag + "\n  </application>");
  fs.writeFileSync(manifestPath, updated, "utf8");
'

(
  cd android
  ./gradlew app:bundleRelease \
    --init-script "$MEMEX_ANDROID_SIGNING_INIT_SCRIPT" \
    --no-daemon
)
EOF
chmod 700 "$inner_script"

export MEMEX_ANDROID_KEYSTORE_PATH="$keystore"
export MEMEX_ANDROID_KEYSTORE_PASSWORD="$ANDROID_KEYSTORE_PASSWORD"
export MEMEX_ANDROID_KEY_ALIAS="$ANDROID_KEY_ALIAS"
export MEMEX_ANDROID_KEY_PASSWORD="$ANDROID_KEY_PASSWORD"
export MEMEX_ANDROID_VERSION_CODE="$ANDROID_VERSION_CODE"
export MEMEX_ANDROID_SIGNING_INIT_SCRIPT="$init_script"

(
  cd "$mobile_root"
  pnpm dlx eas-cli@latest env:exec production "bash \"$inner_script\"" --non-interactive
)

mkdir -p "$repo_root/dist/client/mobile"
aab="$repo_root/dist/client/mobile/memex-production.aab"
cp "$mobile_root/android/app/build/outputs/bundle/release/app-release.aab" "$aab"

jarsigner -verify "$aab"
cert_info=$(keytool -printcert -jarfile "$aab")
if grep -qi "Android Debug" <<< "$cert_info"; then
  echo "::error::Production AAB is signed with the Android Debug certificate."
  exit 1
fi
