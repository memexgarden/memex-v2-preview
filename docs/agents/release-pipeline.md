# Automated release pipeline

Every merge into `main` runs `.github/workflows/release.yml`, which calls
`release-pipeline.yml`. It ships only the targets whose inputs changed since
their last successful release. The merged pull request is the approval: no
release step waits for a person.

Mobile releases and the local mobile review are in
[Mobile release pipeline](release-pipeline-mobile.md).

## How a merge becomes a release

1. **Target hashes** (`scripts/deploy/release/target-hashes.mjs`). Each target
   gets a hash of its inputs at the merged commit. A change to docs, tests or
   another touchpoint leaves the hash alone, so the target does not ship.
   - `backend` combines the staging component hashes from
     `scripts/deploy/staging-components.mjs` with the hosted service configs.
   - `mobile-native-*` uses the Expo fingerprint, and `mobile-ota-*` hashes
     the app bundle inputs. See the mobile document.
   - The other targets hash the build and packaging inputs of their
     touchpoint.
2. **Ledger** (`scripts/deploy/release/ledger.mjs`). The live state of each
   target is a GitHub Deployment in environment `release/<targetId>` with the
   payload `{ "hash", "sha" }`. A target is recorded only after it ships, so a
   failed release is retried by the next merge.
3. **Plan** (`scripts/deploy/release/plan.mjs`). Compares the hashes with the
   ledger and schedules every target whose hash changed. When
   `mobile-native-<platform>` ships, `mobile-ota-<platform>` is dropped,
   because the store build already contains the bundle.
4. **Backend first.** One release runs at a time (`concurrency: release-main`).
   The `backend` job starts `release-backend.yml` in the private operations
   repository (`OPS_REPOSITORY`), finds the run by its name
   `backend release <request_id>`, and waits for it. The other targets start
   after the backend succeeded or was skipped.
5. **Versions** (`scripts/deploy/release/set-release-versions.mjs`). Store
   versions come from `GITHUB_RUN_NUMBER` and the UTC date at release time and
   are never committed. Each release job runs it, then
   `pnpm run sync:release-version`.
6. **Protection.** `.github/CODEOWNERS` requires the owner's review for
   `/.github/workflows/`, `/scripts/deploy/` and `CODEOWNERS` itself. Release
   jobs run on GitHub-hosted runners only.

## Rehearsal

`release-rehearsal.yml` runs the same pipeline on request
(`gh workflow run release-rehearsal.yml`, optionally with `-f sha=<commit>`).
It schedules every target, each on its own, and runs each job up to its publish
step. In place of each publish step it makes a read-only check of the
credentials: the backend dry run signs in to the Railway MCP and builds every
service archive, the stores and Expo are read, the update bundle is exported
and release repositories get a `git push --dry-run`. `npm publish --dry-run`
checks the SDK package but not the npm trusted publisher. A rehearsal changes
no store, repository, deployment or ledger entry.

To pause automatic releases, disable the Release workflow
(`gh workflow disable release.yml`). Rehearsals keep working.

## Targets

| Target                  | Ships to                                          | Workflow                       |
| ----------------------- | ------------------------------------------------- | ------------------------------ |
| `backend`               | Migrations, hosted services, web and edge         | `release.yml` + ops repository |
| `mobile-ota-ios`        | EAS Update, iOS                                   | `release-mobile-ota.yml`       |
| `mobile-ota-android`    | EAS Update, Android                               | `release-mobile-ota.yml`       |
| `mobile-native-ios`     | App Store, submitted for review, released at once | `release-mobile-native.yml`    |
| `mobile-native-android` | Google Play production track at 100%              | `release-mobile-native.yml`    |
| `extension`             | Chrome Web Store                                  | `release-extension.yml`        |
| `obsidian`              | GitHub release of `memexgarden/memex-obsidian`    | `release-obsidian.yml`         |
| `sdk`                   | npm `memex-sdk` with trusted publishing           | `release-sdk.yml`              |
| `plugin-claude`         | `memexgarden/memex-claude`                        | `release-agent-plugins.yml`    |
| `plugin-chatgpt`        | `memexgarden/memex-chatgpt`                       | `release-agent-plugins.yml`    |
| `plugin-grok`           | `memexgarden/memex-grok` and the xAI marketplace  | `release-agent-plugins.yml`    |

## Backend

The ops workflow checks that the product commit is on `main`, joins the
tailnet as `tag:memex-release-ci`, and runs `pnpm run deploy:backend --ci`.
The deploy script signs in to the Railway MCP with a GitHub OIDC token
(audience `railway-ops-mcp`) instead of Touch ID. The MCP accepts that token
only from the ops repository's release workflow on `main` and only for the
release tools. Every backend change redeploys all services and waits until
each deployment is live. Then the workflow deploys web and edge and checks the
public health URL.

When a backend release changes the MCP tools (`mcp-tools-hash.mjs`), the run
summary asks for a rescan of the Memex plugin at
https://platform.openai.com/plugins. OpenAI has no API for it; without the
rescan ChatGPT picks up the change at its next daily scan.

## Chrome extension

While Chrome still reviews an earlier version, the job uploads nothing, warns
in the run and leaves the ledger unchanged. The next release after the review
ships the extension. Replacing the version in review would restart its review.
This needs API v2, so set `CHROME_WEB_STORE_PUBLISHER_ID`: API v1 does not
report the review state, and the job always uploads there.

## Agent plugins

`release-agent-plugins.yml` validates each plugin, pushes it to its release
repository and creates a GitHub release. The ChatGPT plugin's directory listing needs a manual ZIP upload in
OpenAI's dashboard when skills or metadata change, and the run summary links
it. The Grok plugin is one package for Grok Build and Grok Bot; the job opens
a pull request on `xai-org/plugin-marketplace` that pins the new commit.

## Setup

Secrets go in the Actions secrets of the product repository.

| Name                                                                              | For                           |
| --------------------------------------------------------------------------------- | ----------------------------- |
| `MEMEX_OPS_DISPATCH_TOKEN`                                                        | Start and watch backend runs  |
| `EXPO_TOKEN`                                                                      | Mobile                        |
| `EXPO_UPDATES_CODE_SIGNING_PRIVATE_KEY`                                           | Signing over-the-air updates  |
| `EXPO_UPDATES_CODE_SIGNING_CERTIFICATE`                                           | Signing over-the-air updates  |
| `E2E_OPENROUTER_API_KEY`                                                          | Release build check           |
| iOS and Android signing and store secrets                                         | See the mobile document       |
| `CHROME_WEB_STORE_CLIENT_ID`, `_CLIENT_SECRET`, `_REFRESH_TOKEN`, `_EXTENSION_ID` | Extension                     |
| `OBSIDIAN_RELEASE_REPO_PUSH_TOKEN`                                                | Obsidian                      |
| `PLUGIN_RELEASE_REPO_PUSH_TOKEN`                                                  | Agent plugins                 |
| `XAI_MARKETPLACE_PR_TOKEN`, once the plugin is listed in the xAI marketplace      | Grok marketplace pull request |

Repository variables: `OPS_REPOSITORY`, and optionally
`CHROME_WEB_STORE_PUBLISHER_ID`, `CHROME_WEB_STORE_API_VERSION` and
`CHROME_WEB_STORE_DEPLOY_PERCENTAGE`. The SDK needs no secret: register this
repository and `release.yml` as a trusted publisher of `memex-sdk` on npm. npm
checks the workflow that starts the release, not the one that publishes. The
job sets `repository.url` to the publishing repository, which npm provenance
requires.

The operations repository needs `PRODUCT_REPOSITORY`, `RAILWAY_OPS_MCP_URL`,
`MEMEX_PUBLIC_HEALTH_URL`, `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET`,
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The Railway MCP needs the
principal in `MCP_GITHUB_OIDC_PRINCIPALS`, and the tailnet policy must let
`tag:memex-release-ci` reach it.
