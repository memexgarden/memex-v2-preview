# Automated release pipeline

Every merge into `main` runs `.github/workflows/release.yml` and ships only the targets whose inputs changed since their last successful deployment. The merged pull request is the release approval.

## How it works and why

1. **Content-addressed target hashes (`scripts/deploy/release/target-hashes.mjs`)**: Each target has a deterministic input hash computed at the merged commit SHA (`--ref <sha>`). Unrelated edits (docs, tests, other touchpoints) do not change a target's hash, so unchanged targets do not re-ship.
   - `backend` combines all staging component hashes from `scripts/deploy/staging-components.mjs` (`web`, `runtime`, `functions`, `auth`, `storageGateway`, `restGateway`, `migrations`, `infra`) plus hosted Cloudflare/Railway service configs and web SEO/finalizer scripts.
   - `mobile-native-ios` and `mobile-native-android` use `createFingerprintAsync` from `@expo/fingerprint` with options sourced only from `client/touchpoints/mobile/fingerprint.config.js`, so CI planning matches Expo `runtimeVersion: { policy: "fingerprint" }`.
   - `mobile-ota-ios` and `mobile-ota-android` hash `MOBILE_APP_BUNDLE_PATHSPECS` from `scripts/deploy/release/mobile-inputs.mjs`.
   - `extension`, `obsidian`, `sdk`, `plugin-claude`, `plugin-chatgpt`, and `plugin-grok` hash the build and packaging inputs of each touchpoint.
2. **GitHub Deployments ledger (`scripts/deploy/release/ledger.mjs`)**: Live state is stored in GitHub Deployments on this repository under environment `release/<targetId>` with payload `{ "hash": "...", "sha": "..." }`. The latest deployment whose current status is `success` is the live state. Failed runs record nothing, so the next merge retries automatically without manual intervention.
3. **Pure planning (`scripts/deploy/release/plan.mjs`)**: Compares current hashes against the ledger and filters by the repository variable `RELEASE_TARGETS`. If `mobile-native-<platform>` is scheduled in a run, `mobile-ota-<platform>` is dropped because the native build already contains the updated JS bundle.
4. **Backend-first ordering (`.github/workflows/release.yml`)**: `concurrency: { group: release-main, cancel-in-progress: false }` serializes releases so deployments cannot race. `backend` runs first by dispatching `release-backend.yml` in the private `memexgarden/memex-ops` repository, finding the run by its `run-name` (`backend release <request_id>`), watching it to completion, and recording `backend` only on success. All other release workflows run after `backend` succeeds or is skipped.
5. **Release-time store versions (`scripts/deploy/release/set-release-versions.mjs`)**: Store versions are computed from `GITHUB_RUN_NUMBER` and the UTC date in the CI workspace only and are never committed back to `main`. Each callee runs `set-release-versions.mjs --targets <ids>` followed by `pnpm run sync:release-version` before building.
6. **Workflow and script protection (`.github/CODEOWNERS`)**: Changes to `/.github/workflows/`, `/scripts/deploy/`, and `/.github/CODEOWNERS` require review from `@blackforestboi`. All release jobs run on GitHub-hosted runners (`ubuntu-latest` / `macos-*`), never on shared self-hosted CI runners.

## Target table

| Target ID               | Built and deployed by                                                | Workflow file                                                                                           | Input hash source                                                       | Release-time version format                                               |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `backend`               | Migrations, hosted backend services, hosted web/edge via `memex-ops` | Caller job in `.github/workflows/release.yml`; worker `memex-ops/.github/workflows/release-backend.yml` | Staging component hashes + `infra` + Cloudflare/Railway service configs | Git commit SHA (no store version)                                         |
| `mobile-ota-ios`        | EAS Update (iOS)                                                     | `.github/workflows/release-mobile-ota.yml`                                                              | `MOBILE_APP_BUNDLE_PATHSPECS` (excluding `*.android.*`)                 | Runtime fingerprint (no store version)                                    |
| `mobile-ota-android`    | EAS Update (Android)                                                 | `.github/workflows/release-mobile-ota.yml`                                                              | `MOBILE_APP_BUNDLE_PATHSPECS` (excluding `*.ios.*`)                     | Runtime fingerprint (no store version)                                    |
| `mobile-native-ios`     | macOS runner build + App Store submit                                | `.github/workflows/release-mobile-native.yml`                                                           | `@expo/fingerprint` (`platforms: ["ios"]`)                              | Marketing `YYYY.M.D` + build number from `GITHUB_RUN_NUMBER`              |
| `mobile-native-android` | Runner build + Google Play production track (100% rollout)           | `.github/workflows/release-mobile-native.yml`                                                           | `@expo/fingerprint` (`platforms: ["android"]`)                          | `versionName` `YYYY.M.D` + `versionCode` integer from `GITHUB_RUN_NUMBER` |
| `extension`             | Chrome Web Store                                                     | `.github/workflows/release-extension.yml`                                                               | Extension sources, `client/src`, `common`, build scripts, static assets | `YYYY.M.D.<run>` (each part <= 65535)                                     |
| `obsidian`              | GitHub release on `memexgarden/memex-obsidian`                       | `.github/workflows/release-obsidian.yml`                                                                | Obsidian sources, `client/src`, `common`, fonts, packaging script       | Strict semver `YYYY.M.<day*10000+run>`                                    |
| `sdk`                   | npm `memex-sdk`                                                      | `.github/workflows/release-sdk.yml`                                                                     | `client/touchpoints/sdk`, root tsconfigs, lockfile                      | Strict semver `YYYY.M.<day*10000+run>`                                    |
| `plugin-claude`         | Push to `memexgarden/memex-claude`                                   | `.github/workflows/release-agent-plugins.yml`                                                           | Claude plugin folder, shared agent-plugin source, marketplace manifest  | Strict semver `YYYY.M.<day*10000+run>`                                    |
| `plugin-chatgpt`        | Push to `memexgarden/memex-chatgpt`                                  | `.github/workflows/release-agent-plugins.yml`                                                           | ChatGPT plugin folder, shared agent-plugin source, marketplace manifest | Strict semver `YYYY.M.<day*10000+run>`                                    |
| `plugin-grok`           | Push to `memexgarden/memex-grok`                                     | `.github/workflows/release-agent-plugins.yml`                                                           | Grok plugin folder, shared agent-plugin source, adapter packager        | Strict semver `YYYY.M.<day*10000+run>`                                    |

## Rollout switch (`RELEASE_TARGETS`)

Repository variable `RELEASE_TARGETS` holds a comma-separated list of target IDs that are allowed to ship on merges to `main`.

- Empty or unset: nothing ships. The `plan` job still runs and prints which targets changed.
- Partial rollout (for example `sdk,obsidian,plugin-claude`): only listed targets ship when their hash differs from the ledger.
- Full rollout: `backend,mobile-ota-ios,mobile-ota-android,mobile-native-ios,mobile-native-android,extension,obsidian,sdk,plugin-claude,plugin-chatgpt,plugin-grok`.
- Unknown target IDs fail the `plan` job immediately so typos are caught instead of silently ignored.

## Setup checklist (secrets and variables — names only)

### Public product repository (`memexgarden/memex-v2-preview`)

- [ ] Configure GitHub Environment `production`.
- [ ] Configure branch protection on `main` to require CODEOWNERS review (`@blackforestboi` for `/.github/workflows/`, `/scripts/deploy/`, `/.github/CODEOWNERS`).
- [ ] Repository variable `RELEASE_TARGETS`: start empty and add target IDs as each target's credentials are configured.
- [ ] Environment secret `MEMEX_OPS_DISPATCH_TOKEN`: fine-grained PAT or GitHub App token with Actions write/read permission on `memexgarden/memex-ops` so `release.yml` can dispatch and watch `release-backend.yml`.
- [ ] Built-in `GITHUB_TOKEN` (no setup needed): granted `deployments: read` in `plan`, `deployments: write` in release jobs, and `id-token: write` for callees that use OIDC.

### Operations repository (`memexgarden/memex-ops`, private)

- [ ] Repository or environment variable `RAILWAY_OPS_MCP_URL`
- [ ] Secret `TS_OAUTH_CLIENT_ID`
- [ ] Secret `TS_OAUTH_SECRET`

<!-- WORKSTREAM_SECTIONS_START -->

## Workstream B1: Mobile native fingerprint and config

<!-- LEAD_FILL: Workstream B1 details (`fingerprint.config.js`, `runtimeVersion: { policy: "fingerprint" }`, any variables/secrets) -->

## Workstream B2: Mobile native build and store submission

<!-- LEAD_FILL: Workstream B2 details (`release-mobile-native.yml`, fastlane metadata paths, iOS/Android signing and store secrets/variables) -->

## Workstream C: Mobile OTA updates and release notes check

<!-- LEAD_FILL: Workstream C details (`release-mobile-ota.yml`, `mobile-inputs.mjs`, `check-release-notes.mjs`, EAS secrets/variables) -->

## Workstream D: Chrome extension, Obsidian plugin, and SDK

<!-- LEAD_FILL: Workstream D details (`release-extension.yml`, `release-obsidian.yml`, `release-sdk.yml`, Chrome Web Store / GitHub release / npm secrets/variables) -->

## Workstream E1 and E2: Agent plugins and ChatGPT/Grok packaging

<!-- LEAD_FILL: Workstream E1/E2 details (`release-agent-plugins.yml`, plugin repo push credentials, ChatGPT rename and unified Grok package) -->

## Ops workstream: Hosted backend release and OIDC Railway MCP

<!-- LEAD_FILL: Ops workstream details (`memex-ops/.github/workflows/release-backend.yml`, non-interactive `deploy-backend.mjs`, OIDC principal checks in `railway-ops-mcp`) -->
<!-- WORKSTREAM_SECTIONS_END -->
