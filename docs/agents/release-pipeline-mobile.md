# Mobile release pipeline

How a merge into `main` updates the mobile app, and how the local review
checks mobile changes before a merge. The rest of the pipeline is in
[Automated release pipeline](release-pipeline.md).

## Over the air or a store build

`app.base.json` sets `runtimeVersion: { policy: "fingerprint" }`. The Expo
fingerprint, configured in `client/touchpoints/mobile/fingerprint.config.js`,
hashes everything native: dependencies with native code, config plugins and
native config. A JavaScript-only change keeps the fingerprint.

- **Fingerprint unchanged, bundle inputs changed**: `mobile-ota-<platform>`
  publishes an EAS Update to the `production` channel. Installed apps with the
  same runtime version load it on their next start.
- **Fingerprint changed**: `mobile-native-<platform>` builds a new store app,
  and no update is published for that platform.

The bundle inputs are `MOBILE_APP_BUNDLE_PATHSPECS` in
`scripts/deploy/release/mobile-inputs.mjs`: the files Metro bundles, without
tests, docs, store listings and fastlane metadata. The over-the-air hash also
includes `pnpm-lock.yaml` and `patches`, because exact JavaScript dependency
versions end up in the bundle.

Updates are not signed with a key of our own, because EAS Update accepts such
signatures only on a paid Expo plan. Apps load them over HTTPS from Expo.

## Store builds

`release-mobile-native.yml` builds on GitHub-hosted runners, iOS on macOS and
Android on Linux, and never uses EAS Build. `eas env:exec production` only
loads the production `EXPO_PUBLIC_*` variables.

1. Check the secrets and the store release notes
   (`check-release-notes.mjs --validate`). Android also sets the versions here.
2. **Release build check.** Start an isolated E2E backend, build a Release app
   of the same commit and run the native E2E suite with
   `testing/e2e/mobile/ci-device-provider.ts`. A device `.ipa` cannot run in
   the iOS Simulator, so iOS tests the Release simulator build of the commit.
   Android tests on an API 36 emulator. A failure stops the release.
   Only the iOS tests use the larger `macos-26-xlarge` runner, because the
   free one is too slow for the simulator. It is billed per minute, so the
   organization's GitHub Actions budget must allow it. Free runners build the
   test app before it and the store app after it.
3. Set the iOS version, then build the signed store app: `fastlane/build-ios-release.sh` for the `.ipa`
   and `fastlane/build-android-release.sh` for the `.aab`.
4. Submit with fastlane (`client/touchpoints/mobile/fastlane/Fastfile`):
   - `fastlane ios release` uploads the `.ipa`, submits it for review with
     automatic release and no phased release.
   - `fastlane android release` uploads the `.aab` to the production track at
     100%.
5. Record the target in the ledger.

The iOS build number and Android version code are the stored value in
`config/release-version.json` plus `GITHUB_RUN_NUMBER`. Set the stored values
above the numbers already in App Store Connect and Google Play before the
first release.

### Store release notes

The store notes are
`client/touchpoints/mobile/fastlane/metadata/en-US/release_notes.txt` (App
Store, at most 4,000 characters) and
`client/touchpoints/mobile/fastlane/metadata/android/en-US/changelogs/default.txt`
(Google Play, at most 500 characters). When a change alters the fingerprint,
the local review requires both files to be updated: the agent writes them from
`changelogs/` and the branch's commits, and the merge approves them.

### Store secrets

- iOS: `IOS_DISTRIBUTION_CERT_P12_BASE64`, `IOS_DISTRIBUTION_CERT_PASSWORD`,
  `IOS_PROVISIONING_PROFILE_BASE64`,
  `IOS_SHARE_EXTENSION_PROVISIONING_PROFILE_BASE64`,
  `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`,
  `APP_STORE_CONNECT_API_KEY_BASE64`.
- Android: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `GOOGLE_SERVICE_ACCOUNT_JSON`.
- Both: `EXPO_TOKEN`, and optionally `E2E_STRIPE_SECRET_KEY`.

## Local mobile review

`pnpm run ci:local:project`, which `pr:ship` and `pr:push` run, ends with
`scripts/dev/local-mobile-review.mjs`. It compares the working tree with the
merge base of `origin/main`:

- **App bundle or fingerprint changed**: builds the Release app and runs the
  full native suite on iOS, and on Android when an AVD is available. Shared
  code counts only when the app imports it (`mobile-closure.mjs`).
- **Only the share receptor changed**: runs only
  `testing/e2e/mobile/mobile-saved-page/share-url-from-browser.e2e.ts`. The
  share receptor is the web code that receives a shared item,
  `MOBILE_SHARE_RECEPTOR_PATHSPECS` in `mobile-inputs.mjs`. Other dashboard
  changes have their own tests.
- **Neither changed**: prints one line and passes.

`pr:check` does not run this review, so a contributor needs no Mac. It names the
review in its output when the branch changes one of these inputs.

The review also checks the store release notes when the fingerprint changed, and runs
`scripts/checks/check-share-receptor-paths.mjs`. That check fails when the
share receptor imports a feature outside its pathspecs, so the list cannot
silently miss a dependency.

Builds and passes are cached in `.cache/local-mobile-review/`; `--fresh`
reruns. The review needs an isolated E2E namespace
(`pnpm run e2e:ns up <ns>`, default `mobile`) with
`STRIPE_SECRET_KEY` in its `provider-keys.env` and a current web build, plus an
iPhone simulator. When something is missing it fails and prints the
command that fixes it.

Active reviews wait for the shared `ci-local-project` machine lock across
worktrees so native builds, simulators and rendering benchmarks do not compete
for CPU. Each active review still leases its own device
(`mobile-device-lease.mjs`), boots it and shuts it down at the end. It
never takes a device that is already booted, because another review, T3 Code or
a person may use it. `MEMEX_MOBILE_REVIEW_IOS_DEVICE_ID` names one to use
anyway.
