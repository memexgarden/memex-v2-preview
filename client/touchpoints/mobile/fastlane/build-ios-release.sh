#!/usr/bin/env bash
# Decodes CI iOS signing material into a temporary directory, writes
# credentials.json for build-ios-production-local.mjs, and archives the store IPA.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../../../.." && pwd)
mobile_root="$repo_root/client/touchpoints/mobile"
signing_dir="${RUNNER_TEMP:-/tmp}/ios-signing-$$"

cleanup() {
  rm -rf "$signing_dir"
  rm -f "$mobile_root/credentials.json" "$mobile_root/certs/certificate.pem"
}
trap cleanup EXIT

# Discard any local-backend E2E native files before production prebuild.
rm -rf "$mobile_root/ios"

mkdir -p "$signing_dir"
chmod 700 "$signing_dir"

printf '%s' "$IOS_DISTRIBUTION_CERT_P12_BASE64" | base64 --decode > "$signing_dir/distribution.p12"
printf '%s' "$IOS_PROVISIONING_PROFILE_BASE64" | base64 --decode > "$signing_dir/memex.mobileprovision"
printf '%s' "$IOS_SHARE_EXTENSION_PROVISIONING_PROFILE_BASE64" | base64 --decode > "$signing_dir/share-extension.mobileprovision"
chmod 600 "$signing_dir"/*

# Store builds trust only updates signed with the matching private key.
: "${EXPO_UPDATES_CODE_SIGNING_CERTIFICATE:?Missing EXPO_UPDATES_CODE_SIGNING_CERTIFICATE}"
mkdir -p "$mobile_root/certs"
printf '%s\n' "$EXPO_UPDATES_CODE_SIGNING_CERTIFICATE" > "$mobile_root/certs/certificate.pem"
chmod 600 "$mobile_root/certs/certificate.pem"

SIGNING_DIR="$signing_dir" CREDENTIALS_PATH="$mobile_root/credentials.json" node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = process.env.SIGNING_DIR;
  const cert = {
    path: path.join(dir, "distribution.p12"),
    password: process.env.IOS_DISTRIBUTION_CERT_PASSWORD,
  };
  const credentials = {
    ios: {
      Memex: {
        provisioningProfilePath: path.join(dir, "memex.mobileprovision"),
        distributionCertificate: cert,
      },
      ShareExtension: {
        provisioningProfilePath: path.join(dir, "share-extension.mobileprovision"),
        distributionCertificate: cert,
      },
    },
  };
  fs.writeFileSync(
    process.env.CREDENTIALS_PATH,
    JSON.stringify(credentials, null, 2) + "\n",
    { mode: 0o600 },
  );
'

node "$mobile_root/scripts/build-ios-production-local.mjs"
test -f "$repo_root/dist/client/mobile/memex-production.ipa"
