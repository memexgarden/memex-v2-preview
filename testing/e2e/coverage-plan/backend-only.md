# Coverage plan: backend paths with no UI entry point

Area: `server/src/features/*`, `server/src/runtime/background-workers`,
`server/services/*` (edge router, provider runtime, functions, auth), the public
API and `memex-sdk` (`client/touchpoints/sdk`), the MCP server, Stripe and
RevenueCat webhooks, credit accounting, authorization of crafted requests, the
migration runner, content indexing (embeddings + Qdrant), the Realtime change
feed and the native launcher (`server/launcher`).

Rule applied (boilerplate `docs/agents/testing.md`, "Choose the test by risk"):
a backend entry test is used only where no UI Logic path exists: HTTP
middleware contracts, crafted authorization requests the UI cannot send,
schema/RLS checks, operator commands, background workers and server-only
pipelines. Flows a user starts in the web app or extension (save, search, tag,
share, delete account, chat) belong to the UI plans; this file covers only
their backend-only edges (access refusal, durable state, recovery). Provider
wire formats use provider adapter replay with real, redacted captures.

Read for this plan: root `AGENTS.md`, `docs/agents/testing.md`,
`.cache/e2e-round/SHARED-BRIEF.md`, `.cache/e2e-round/MAPPING-BRIEF.md`,
boilerplate `docs/agents/testing.md` and `.agents/skills/write-integration-test/SKILL.md`
(origin/main), `server/src/features/AGENTS.md`, `server/src/runtime/background-workers/AGENTS.md`,
`server/src/features/twitter/AGENTS.md`, `server/src/features/x-sync/AGENTS.md`.

---

## 0. Test infrastructure after the nuke (state on 2026-12-08, read-only inspection)

Nothing below was run (brief: no test suites). Statements come from files and
git history.

### What the nuke removed

Commit `d9fbcac9d` ("Remove test suites for the risk-based testing rework",
2026-11-22) deleted 845 files: every backend feature test (225 under the old
`backend/`, e.g. 38 search, 24 page-interactions, 19 sharing, 15 users, 12
entitlements, 12 twitter-bot, 5 mcp-server), all runner tests
(`backend/scripts/background-workers/**/*.test.mjs`), function-runtime tests
(`direct-invoke`, `internal-invoke`, `functions-jwt-config`), the six
provider-runtime tests, `memex-sdk/src/index.test.ts`, the edge router's
`viewer-proxy.test.ts`, and the old OpenHands e2e tree. It kept the helpers.

### What survives

| Piece                     | Path                                                                                                                                                                                                                                                  | State                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root multi-project Vitest | `vitest.config.ts`                                                                                                                                                                                                                                    | Projects: client, server, mobile. Provider runtime and SDK are not in it.                                                                                                                                                                                                                                                                                                                                  |
| Server Vitest             | `server/vitest.config.ts` (`pnpm --filter server run test`)                                                                                                                                                                                           | Exists. `fileParallelism: false`. `includeSource` still lists the removed `src/features/feeds/services/test.ts` (harmless no-match). Only test file left: `server/src/features/mcp-server/oauth-linking.test.ts`.                                                                                                                                                                                          |
| Client Vitest             | `client/vitest.config.ts`                                                                                                                                                                                                                             | Exists, happy-dom. `include` still lists the removed `src/features/readwise-import/services/test.ts` (no-match). ~25 component/unit tests remain.                                                                                                                                                                                                                                                          |
| Provider runtime Vitest   | `server/services/railway/provider-runtime/vitest.config.ts`, script `test`                                                                                                                                                                            | Exists, `src/**/*.test.ts`, zero test files.                                                                                                                                                                                                                                                                                                                                                               |
| SDK                       | `client/touchpoints/sdk/package.json` script `test: vitest run`                                                                                                                                                                                       | No vitest config and no test file.                                                                                                                                                                                                                                                                                                                                                                         |
| Type-check of tests       | `server/tsconfig.tests.json`, `client/tsconfig.tests.json`                                                                                                                                                                                            | Exist (`pnpm run check:backend:tests`, `check:ext:tests`).                                                                                                                                                                                                                                                                                                                                                 |
| Legacy backend fixture    | `server/src/features/testing/setup.ts` → `setupBackendTest()`                                                                                                                                                                                         | Memex's own harness, not the boilerplate's. Talks to a **running** stack through supabase-js (`createRoutedDatabaseClient`) with `MEMEX_API_URL` + `MEMEX_SERVICE_ROLE_KEY`; `assertLocalTestTarget` refuses non-loopback URLs. Gives `deps`, `testUser`, `backgroundTasks`, `callFunction(handler, input, {userId})`, `invokeRegisteredFunction(name, …)`, `callOnRequestFunction(handler, MockRequest)`. |
| Database wipe + test user | `common/src/features/testing/database.ts` (`clearTestDatabaseData`, `setupDatabaseTestUser`)                                                                                                                                                          | Wipes **all** user data of the target DB and creates users through `db.auth.admin.*` (supabase-js admin API).                                                                                                                                                                                                                                                                                              |
| Fake provider services    | `server/src/services/test.ts` → `createTestBackendServices`, `TestBackendServiceOverrides` (2 626 lines: Stripe, RevenueCat, OpenRouter, X, YouTube, TikTok, Reddit, Facebook, Instagram, transcription, Airtable, Featurebase…)                      | Present. Allowed by the boilerplate for app business-logic tests ("fake external provider from the test composition root"); not allowed as provider-wire evidence.                                                                                                                                                                                                                                         |
| Client harness            | `client/src/features/testing/setup.ts` → `setupWebExtensionTest`, `getTestBackendConfig`; `client/src/services/background/tests.ts` → `setupBackgroundTestServices`; `client/src/services/content-script/tests.ts` → `setupContentScriptTestServices` | Present; same running-stack model (default URL `http://127.0.0.1:54321`).                                                                                                                                                                                                                                                                                                                                  |
| External HTTP replay      | `client/src/features/core/tests/external-http-replay.ts` (+ `.unit.test.ts`), template-owned                                                                                                                                                          | Present on the client side only. `scripts/external-http-replay.test.ts` (template) imports it by relative path. No server copy, no `server/testing` export.                                                                                                                                                                                                                                                |
| Real provider captures    | `common/src/features/testing/{facebook,instagram}-*.json` (+ `*.derived-fixture.json`, asset folders)                                                                                                                                                 | Only Facebook and Instagram. Provenance fields not checked against the replay helper's format.                                                                                                                                                                                                                                                                                                             |
| Local stack               | `server/launcher/cli.mjs --home <dir> --port-offset <N>`                                                                                                                                                                                              | Runs postgres, rest (PostgREST), realtime, qdrant, object-storage, core (auth + storage gateway + functions + server), gateway (Caddy), workers, provider-runtime.                                                                                                                                                                                                                                         |

### What the boilerplate has that Memex lacks

Memex lists these paths in `template-version.json` `ownPaths` (Memex keeps its
own tests and test harness) but never created them:

- `server/src/features/core/tests/api.ts` and `index.ts` → no `createTestBackend`,
  no `createDatabase({snapshot})`, `createDatabaseSnapshot`, `migrateTestDatabase`,
  `createTestOwner`, `signInTestOwner`, `attachTestServer`.
- `server/src/features/core/tests/external-http-replay.ts` and a `server/testing`
  alias/export.
- `client/src/features/core/tests/full-application.ts`, `global-setup.ts`,
  `index.ts`, `test-owner.ts`, `memory-key-value-store.ts` → no `setupLogicTest`,
  no `createFullApplication`, no per-test isolated database, no migrated owner
  snapshot, no transport controls (`holdNextRequest`, `holdNextResponse`,
  `goOffline`, `failNextRequestAtGateway`), no `restartBackend()`.

The boilerplate's fixture runs in-process on PGlite. Memex cannot reuse that
directly: its backend is PostgREST + Realtime + Qdrant + object storage + a
Better-Auth-based auth service + RPC-heavy SQL, reached through supabase-js.

### Exactly what is missing to write backend integration tests here

1. **A per-test (or per-file) isolated backend.** `setupBackendTest` wipes the
   whole target database (`clearTestDatabaseData`), which breaks the
   boilerplate rule "tests must not erase another test's data" as soon as two
   files share a stack. Need: one launcher stack per Vitest worker (`--home
.cache/e2e/<ns> --port-offset <N>`, owned by the harness agent) **or**
   per-test users with case-scoped reads and no global wipe. Decision needed
   (see open questions).
2. **Env injection from the isolated stack.** `ensureBackendTestEnv` reads
   `server/services/local/.env`, which no longer exists. Tests need
   `MEMEX_API_URL`, `MEMEX_SERVICE_ROLE_KEY`, `MEMEX_ANON_KEY`,
   `MEMEX_DATABASE_URL` (direct `pg` reads for assertions), Qdrant URL,
   object-storage endpoint, `BACKGROUND_WORKER_SERVICE_TOKEN`, and the test
   webhook secrets, all taken from the launcher home's config. A small
   `server/src/features/testing/stack-env.ts` (project-owned) that reads the
   launcher home is the gap.
3. **Direct database reads for assertions.** The boilerplate asserts on
   `backend.db` independently of Storage. Memex helpers only expose the
   supabase-js client (goes through PostgREST and RLS bypass via service
   role). Need a `pg` pool on the stack's superuser URL for assertions.
4. **Verified test-user creation against the new auth service.**
   `setupDatabaseTestUser` uses `db.auth.admin.createUser/listUsers/deleteUser`
   (supabase-js `/auth/v1/admin/users`). The auth service now serves
   `/api/v1/auth/admin/users` (`server/services/railway/auth/admin.mjs:209`);
   whether the routed client maps one to the other is unverified. First smoke
   step of the round: create + sign in a user on an isolated stack.
5. **A real HTTP entry.** `callFunction` invokes handlers in-process with a
   `MockRequest`, bypassing `function-runtime.ts` (CORS, `requiresAuth`,
   service auth, OAuth scope, API-key resolution). Crafted-authorization cases
   must go through the real functions server (`server/services/railway/functions/server.mjs`
   on the stack's functions port, or the gateway). Need a tiny typed
   `callFunctionOverHttp(name, body, {headers})` helper.
6. **Server-side replay.** Re-export `createExternalHttpReplay` for server
   tests (project-owned `server/src/features/testing/external-http-replay.ts`
   re-export, or a `server/testing` alias in `server/vitest.config.ts`), and a
   way to inject the replay `fetch` into the adapter under test (most Services
   take `fetch` through `setupDatabaseDeps({fetch})`; Stripe/RevenueCat/OpenRouter
   Services must be checked one by one).
7. **Real captures.** None exist for Stripe events, RevenueCat webhooks/REST,
   OpenRouter chat/embeddings, X API (posts, likes webhook, CRC), YouTube
   transcript, AssemblyAI/xAI transcription, Railway deployment webhook. Each
   needs a capture from a test-mode account or Oliver's own production read
   (redacted, with provenance). Without them the replay cases are blocked, not
   faked.
8. **Embedding provider for indexing tests.** `index-content` writes
   embeddings directly (`8f240f5e6`). Either a replayed OpenRouter embeddings
   capture or the test-composition fake (`TestOpenRouterService`) for
   business-logic cases; Qdrant itself stays real (launcher's qdrant).
9. **Background-task draining.** `TestBackgroundTaskTracker` exists; runners
   that LISTEN/NOTIFY need either the stack's `workers` service running with a
   chosen `ENABLED_BACKGROUND_RUNNERS`, or a direct call to the runner's
   feature-logic entry. Need a `waitForRow(sql, predicate, timeout)` helper.
10. **Realtime client helper.** A subscribe-as-user helper on the stack's
    gateway for change-feed and topic-authorization cases.
11. **Vitest project wiring.** Add the SDK and provider runtime to the root
    `vitest.config.ts` projects (or run them by `--filter`); remove the two dead
    include paths when the round touches those configs.
12. **Launcher-level harness.** Launcher, migration and idle-sleep cases spawn
    `server/launcher/cli.mjs` themselves with a private `--home` and offset;
    they cannot share the per-worker stack. Need a `startIsolatedStack({ns, offset})`
    / `stopIsolatedStack` helper (harness agent's tooling, `.cache/e2e-round/HARNESS.md`).
13. **The surviving MCP OAuth test** (`oauth-linking.test.ts`) uses an
    in-memory `McpServerStorageInterface` and `vi`; the boilerplate forbids
    `vi`/fake storage in real-app integration. Keep it as a protocol contract
    test until the stack-backed version below exists, then decide (open question).

Targeted run command once tests exist (never the full suite):
`pnpm --filter server exec vitest run <file>`; provider runtime:
`pnpm --filter ./server/services/railway/provider-runtime exec vitest run <file>`.

---

## function-runtime authorization (server/src/features/self-hosting/function-runtime.ts, server/src/features/mcp-server/oauth.ts)

Surfaces: none directly (every web/extension/mobile/API call passes through it)
Stability: stable (hardened in `5eab6564e`, `9ec3daf2f`; MCP OAuth in `9545da0dd`)

### Workflow: crafted-request-auth-refusal

- Intent: a caller without valid credentials cannot run a user function.
- Entry point(s): HTTP POST to the functions server, e.g. `/save-content-by-url`, `/search`, `/delete-user-account` (79 functions with `requiresAuth: true`).
- Starting state: isolated stack; one signed-in test user (fixture).
- Steps: call with (a) no Authorization, (b) malformed bearer, (c) expired/revoked session token, (d) another user's `x-user-id` with own API key.
- Acceptance: 401 `Authentication required` / `Unauthorized`; no row in `content_entities`, `content_processing_requests` for the call.
- Cases: each group once; valid session passes (control).
- Layer: backend entry — the UI cannot send these requests.
- Real data needed: a real public URL for the save body (from coordinator).
- Blockers: infra items 1–5.
- Priority: P0

### Workflow: api-key-auth

- Intent: an agent/API client authenticates with `x-api-key` (+ optional `x-user-id`).
- Entry point(s): `resolveAuthenticatedRequestUser` (`oauth.ts:1818`), any `requiresAuth` function.
- Starting state: user with an API key created by the trusted key-creation path.
- Steps: call `/search` with the key; with a wrong key; with key + mismatching `x-user-id`; with `?apiKey=` query form.
- Acceptance: valid → 200 scoped to the key owner; invalid → 401 `invalidToken`; mismatch → 401; nothing written.
- Layer: backend entry. Priority: P0. Blockers: find the trusted API-key creation path (UI in settings → fixture may call its function).

### Workflow: worker-service-auth-only-functions

- Intent: internal pipeline functions (`backgroundWorkerFunctionNames`: `enrich-content`, `index-content`, `embed-content`, `auto-tag-content`, `process-pdf-embeddings`, …) refuse public callers.
- Steps: call without `x-background-worker-token`; with a user session only; with the token but missing `x-background-worker-user-id` where the function requires it.
- Acceptance: 401 (`Unauthorized` / `Missing internal service user id`); no stage change on `content_processing_requests`.
- Layer: backend entry. Priority: P0.

### Workflow: cors-origin-refusal

- Intent: browsers on foreign origins cannot call functions with credentials.
- Steps: OPTIONS + POST with `Origin: https://evil.example`; with the app origin; with the extension origin.
- Acceptance: 403 `Origin not allowed` vs. allowed preflight headers.
- Layer: backend entry (HTTP middleware contract). Priority: P1.

### Workflow: oauth-scope-by-method

- Intent: an OAuth token with read scope cannot call a mutating function.
- Steps: token with read-only scope → POST mutating function; GET read.
- Acceptance: 403 insufficient scope with `WWW-Authenticate`; read passes.
- Layer: backend entry. Priority: P1.

## database-rls (server/database/migrations, PostgREST through the gateway)

Surfaces: web/extension/mobile read user data through PostgREST and Realtime
Stability: stable (`9ec3daf2f` "Tighten database grants and access checks", baseline `20261127000000`)

### Workflow: cross-user-row-isolation

- Intent: user B cannot read or change user A's data.
- Entry point(s): PostgREST `/rest/v1/<table>` with B's session token.
- Starting state: user A with one saved page, one note, one view, one chat thread (seeded by A's real functions); user B signed in.
- Steps: B selects, updates, deletes A's rows in `content_entities`, `annotations`, `views`, chat tables, `model_credit_funding_lots`, `stripe_customers`, `billing_webhook_events`, `mcp_oauth_*`.
- Acceptance: empty selects; updates/deletes affect 0 rows (verify with direct `pg` read that A's rows are unchanged).
- Cases: anon key only; authenticated B; service-role control.
- Layer: backend entry (schema/RLS check). Priority: P0.
- Blockers: infra 1–4.

### Workflow: private-functions-not-executable

- Intent: `private.*` and `memex_*` billing RPCs cannot be called by `authenticated`/`anon`.
- Steps: `rpc('memex_grant_model_credits')`, `rpc('memex_reserve_model_invocation')`, `private.queue_user_content_changes` as user B.
- Acceptance: permission denied; `model_credit_funding_lots` unchanged.
- Layer: backend entry. Priority: P0.

### Workflow: inline-content-bodies-rejected

- Intent: page HTML/transcripts never land in `content_entities.metadata` (`20261202001100_reject_inline_content_bodies.sql`).
- Steps: service-role insert with an inline body field.
- Acceptance: constraint violation; no row.
- Layer: backend entry (schema check). Priority: P2.

## public API + memex-sdk (client/touchpoints/sdk/src/index.ts)

Surfaces: external developers and agents (`https://memex.garden/api/*`)
Stability: stable (small surface; SDK test nuked in `d9fbcac9d`)

### Workflow: sdk-save-and-search

- Intent: a developer saves a URL, adds a note and finds it through the SDK.
- Entry point(s): `MemexClient.saveContentByUrl`, `addNoteToContent`, `search`, `searchContent`, `getAvailableTagNames`.
- Starting state: test user with API key; isolated stack; `baseUrl` pointed at the stack gateway's `/api`.
- Steps: save a real public article URL → add a note → search for a phrase from the real article.
- Acceptance: SDK returns the content id; `content_entities` row for the URL owned by the key owner; `annotations` row linked; search result contains the id; `content_processing_requests.stage = completed` (wait).
- Cases: bearer token vs API key; 401 surfaces as the SDK error type with the server message; network failure surfaces (replay helper network-error outcome on the SDK `fetch` option).
- Layer: backend entry through the real SDK (the SDK is the public client; no UI).
- Real data needed: one real public article URL (coordinator), network for fetch, or a captured page served by the stack's fetch path.
- Blockers: infra 1–5; enrichment/embedding provider (infra 8).
- Priority: P0

### Workflow: sdk-agent-create-user

- Intent: an agent creates a Memex user through `agentCreateUser`.
- Entry point(s): `/agent-create-user` (`server/src/features/entitlements/functions/agent-create-user.ts`, `requiresAuth: false`).
- Acceptance: auth user + `user_profiles` row; repeat with same email refused/idempotent per contract; abuse guard (rate/secret) refuses unsigned calls.
- Layer: backend entry. Priority: P1.

### Workflow: sdk-get-available-plans

- Acceptance: returns the plan/credit-pack catalog from `billing-catalog.ts`; unauthenticated allowed.
- Layer: backend entry. Priority: P2.

## agent-actions (server/src/features/agent-actions)

Surfaces: MCP tools, AI runtime, SDK-style agents (`discover-actions`, `execute-action`)
Stability: stable

### Workflow: discover-and-execute-tag-action

- Intent: an agent lists actions and tags saved content.
- Steps: `discover-actions` → `execute-action` (ensure tag on contents, ensure tag in folder) for the user's own content.
- Acceptance: action list contains the tag actions; tag rows created and linked to the content (direct read); re-run is idempotent.
- Cases: unknown action name → 400; content of another user → refused, no tag row; settings actions scope.
- Layer: backend entry (no UI path; UI tagging is covered by the tagging plan). Priority: P1.

### Workflow: get-saved-content-by-url

- Acceptance: returns own saved item; another user's URL not returned. Layer: backend entry. Priority: P2.

## mcp-server (server/src/features/mcp-server)

Surfaces: Claude/ChatGPT connectors over `/api/mcp`; consent screen is web UI (auth plan)
Stability: stable (`9545da0dd`, `d42735dbb`, `495e5bc61`)

### Workflow: oauth-linking-against-real-storage

- Intent: an MCP client registers, gets consent, exchanges a code, refreshes and revokes.
- Entry point(s): `/.well-known/oauth-*`, `/oauth/register`, `/oauth/authorize`, `/oauth/authorize/complete`, `/oauth/token`, `/oauth/revoke`, `/api/mcp`.
- Starting state: signed-in user session (fixture); isolated stack.
- Steps: same flows as `oauth-linking.test.ts`, but on the real functions server and Postgres tables `mcp_oauth_clients`, `_authorization_codes`, `_access_tokens`, `_refresh_tokens`, `_consents`.
- Acceptance: rows created/consumed; code single-use; refresh rotation single-use under concurrency; revoked token → 401 on `/api/mcp`.
- Cases: wrong PKCE, wrong redirect, loopback port rotation, disabled client.
- Layer: backend entry. The existing in-memory test stays as protocol contract until this exists.
- Priority: P1 (protocol already covered in memory; storage atomicity is the gap).

### Workflow: mcp-tools-call

- Intent: an MCP client lists tools and calls search/save.
- Steps: `tools/list`, `tools/call` search with OAuth token; with API key; with no auth.
- Acceptance: tool catalog from `register-tools-from-catalog.ts`; search result for own content; 401 with `resource_metadata` header without auth.
- Layer: backend entry. Priority: P1.

## entitlements: Stripe webhook (server/src/features/entitlements/{functions,logic}/stripe-webhook.ts, model-credit-topups.ts)

Surfaces: none (Stripe → `/stripe-webhook`); purchase UI is in the web plan
Stability: stable (credit-only pricing; `buy-credit-pack`, saved card)

### Workflow: stripe-credit-pack-checkout-completed

- Intent: a paid credit pack adds credits exactly once.
- Entry point(s): POST `/stripe-webhook` with `Stripe-Signature` (`stripe-signature.ts`).
- Starting state: test user with `stripe_customers` row (fixture via trusted path).
- Steps: deliver a real (test-mode) `checkout.session.completed` event for a credit pack, signed with the stack's test webhook secret; deliver it again.
- Acceptance: one `billing_webhook_events` row; one `model_credit_funding_lots` row with the pack's micros; `memex_get_model_credit_balance` reflects it; second delivery → 200, no second lot.
- Cases: bad signature → 400, no rows; stale timestamp → 400; `checkout.session.async_payment_succeeded` grants; `async_payment_failed` grants nothing; unknown event type → 200 ignored.
- Layer: backend entry (webhook, no UI).
- Real data needed: Stripe test-mode event payloads captured with Stripe CLI (`stripe trigger` / `stripe listen --print-json`), redacted.
- Blockers: Stripe test-mode account access; capture provenance.
- Priority: P0

### Workflow: stripe-off-session-pack-payment

- Intent: one-click pack purchase with a saved card credits on `payment_intent.succeeded`.
- Acceptance: one lot per payment intent id; duplicate delivery idempotent.
- Layer: backend entry. Priority: P0. Blockers: same capture need.

### Workflow: stripe-dispute-and-refund-reversal

- Intent: a dispute or refund reverses the funding lot.
- Steps: `charge.dispute.created` → `charge.dispute.closed` (won/lost); refund event.
- Acceptance: `memex_set_model_credit_funding_reversal` effect on the lot; balance decreases (lost) or restores (won); never negative beyond contract.
- Layer: backend entry. Priority: P1.

### Workflow: stripe-subscription-deleted (legacy plans)

- Acceptance: legacy subscriber state cleared per `customer.subscription.deleted`; no credit change. Layer: backend entry. Priority: P2.

## entitlements: RevenueCat and mobile purchases (revenuecat-webhook.ts, sync-mobile-purchase.ts, restore-ios-purchase.ts)

Surfaces: RevenueCat → `/revenuecat-webhook`; mobile app calls sync/restore (mobile plan covers the button)
Stability: stable

### Workflow: revenuecat-non-renewing-purchase

- Intent: an iOS/Android credit pack grants credits once.
- Steps: POST a real `NON_RENEWING_PURCHASE` event with the configured auth header; repeat.
- Acceptance: one funding lot; idempotent on event id.
- Cases: wrong `Authorization` → 401 no rows; `SANDBOX` environment refused unless `REVENUECAT_ALLOW_SANDBOX_PURCHASES`; unknown product id refused.
- Layer: backend entry. Real data: RevenueCat sandbox webhook capture. Blockers: capture. Priority: P0.

### Workflow: sync-mobile-purchase-replay

- Intent: the app asks the server to sync a purchase; the server reads RevenueCat REST.
- Layer: provider adapter replay (RevenueCat REST v1/v2 capture) + backend entry for the credit outcome. Priority: P1. Blockers: capture.

## ai-billing: credit accounting (server/src/features/ai-billing, entitlements/logic/ai-billing.ts)

Surfaces: every Memex-paid AI call (embeddings, summary fallback) and `ai-provider-gateway`
Stability: stable (credit rules from Oct/Nov 2026)

### Workflow: ai-provider-gateway-proxy

- Intent: the gateway proxies OpenRouter for the AI runtime. A custom model always uses the user's own key.
- Entry point(s): `/ai-provider-gateway` (`ai-billing/logic/ai-provider-gateway.ts`).
- Acceptance: custom model with a user key → sent with that key; custom model without one → `provider_key_missing`; streaming body passed through unchanged.
- Cases: missing auth 401; model not allowed refused.
- Layer: provider adapter replay + backend entry. Priority: P1.

### Workflow: openrouter-credential-storage

- Intent: `set-openrouter-credential` / `get-openrouter-credential-status` / `delete-openrouter-credential` store the key encrypted and never return it.
- Note: reachable from settings UI → settings plan owns the user flow; backend-only assertion here: ciphertext at rest, status endpoint never echoes the key, other users cannot read it.
- Layer: backend entry (persistence/secrecy check). Priority: P1.

## content pipeline: save → enrich → index (page-interactions, content-processing, content-enrichment, search, content-bodies)

Surfaces: started from web/extension/mobile/SDK (save flows covered by add-content plan)
Stability: unstable — `8f240f5e6` (direct embedding in the indexing call), `73d0921e5` (indexing resume moved to workers), `server/src/features/search/logic/content-indexing-startup-resume.ts` and `server/src/runtime/background-workers/runners/content-indexing-resume.ts` modified/untracked in the working tree today.

### Workflow: durable-processing-row

- Intent: every save leaves an observable durable record and reaches `completed`.
- Entry point(s): `save-content-entity` → `processing-requests.ts`.
- Steps: save a real public page through the function.
- Acceptance: one `content_processing_requests` row with `original_payload`, `user_id`, `content_entity_id`, stages fetch → enrichment → indexing → completed; `content_entities.lifecycle_status` = `indexing-done`; no auth headers/raw body stored in the row.
- Cases: fetch failure (replayed network error) → row `fetch` failed with error text; a new save of the same URL reuses the failed row and increments `fetch_attempts`; payload without url/external_id reuses only an identical payload.
- Layer: backend entry (pipeline internals; UI only sees the end state). Priority: P0.
- Real data: one real article page (captured HTML via replay of the fetch, provenance = URL + date).

### Workflow: content-body-in-object-storage

- Acceptance: HTML/transcript stored in the `content-bodies` bucket under the entity key; `metadata` has no inline body; delete of the entity removes the object (`content-body-cleanup` runner).
- Layer: backend entry. Priority: P1.

### Workflow: index-writes-chunks-and-qdrant-points

- Intent: indexing produces search chunks, embeddings and Qdrant points for the user's scope.
- Steps: run `index-content` for a saved entity with a replayed/fake embedding provider.
- Acceptance: chunk rows for the entity; Qdrant collection has points with the entity id + user id payload (query Qdrant directly); `qdrant-chunk-indexing` count equals chunk count.
- Cases: re-index replaces, not duplicates; entity delete removes points; shared content indexed once as internal call (`d73cc10dd`).
- Layer: backend entry. Priority: P0.

### Workflow: indexing-startup-resume

- Intent: after a restart, entities with pending chunks finish indexing.
- Steps: leave an entity with pending chunks (stop mid-indexing via held provider replay, or a row condition no app operation produces — allowed by the boilerplate only for that condition), start the `content-indexing-resume` runner.
- Acceptance: pending chunks embedded; startup marker not copied into the replayed request (`8317aeb49`, `497951606`); runs once (no duplicate points).
- Layer: backend entry (worker). Priority: P1. Stability: unstable (uncommitted changes) — write after the change lands.

### Workflow: qdrant-search-sync

- Intent: `qdrant-search-sync` runner keeps Qdrant in step with Postgres (views keyword rules, named-entity merges `327a4f7ff`).
- Acceptance: after a merge/library change, Qdrant payloads match Postgres. Layer: backend entry (worker). Priority: P2.

## search backend edges (server/src/features/search)

Surfaces: web/extension/mobile search (covered by comprehensive-search plan)
Stability: unstable (49 commits since 2026-10-15; ranking rewrites)

### Workflow: search-library-membership-check

- Intent: search never returns content outside the caller's library (`8ac8a62c6`).
- Steps: user B calls `search` / `stream-search` / `execute-view-search` with a query matching only A's content, and with A's view id.
- Acceptance: no A items; view search refused for non-members.
- Layer: backend entry (crafted request). Priority: P0.

### Workflow: shared-search-scope-access

- Intent: a shared search link exposes only the shared scope (`execute-shared-search`, `get-shared-search-scope`).
- Cases: revoked link → refused; expired; scope tampering in the body ignored.
- Layer: backend entry. Priority: P1.

## sharing and views access (server/src/features/sharing, views)

Surfaces: share dialogs in web (UI plan covers the flows)
Stability: stable

### Workflow: crafted-share-access

- Intent: grants are enforced server-side.
- Steps: non-member calls `get-view`, `add-content-to-view`, `update-view`, `delete-view`; claims an invite twice; uses a deleted grant; `update-shared-library-entry-link-permission` on someone else's link.
- Acceptance: refusals; no row changes (direct reads on views/grants tables).
- Layer: backend entry. Priority: P0.

## outbound request hardening (images/fetch-image-proxy, page-interactions/fetch-pdf-proxy, favicon-fetcher, media-transcription URL check)

Surfaces: used by UI, but the attack is a crafted request
Stability: stable (`5eab6564e` outbound requests; `0248d4c1a` IPv4 blocklist fix)

### Workflow: proxy-refuses-private-targets

- Steps: call each proxy with `http://127.0.0.1`, `http://169.254.169.254`, `http://[::1]`, a DNS name resolving to a private IP, a redirect to a private IP; and a real public image/PDF URL as control.
- Acceptance: refused with an error; no outbound request (replay `assertExhausted` with zero exchanges); public control succeeds.
- Cases: media-transcription URL check accepts public IPv4 (regression of `0248d4c1a`).
- Layer: backend entry. Priority: P0.

## background workers runtime (server/src/runtime/background-workers)

Surfaces: none
Stability: stable runtime; runners vary (`742dabd36`, `585fbe03a`, `7f9ed5c6b`)

### Workflow: runner-selection-and-ping

- Intent: only `ENABLED_BACKGROUND_RUNNERS` start; `/ping` answers.
- Acceptance: started runners listed in logs; disabled runner's NOTIFY ignored. Layer: backend entry (process). Priority: P2.

### Workflow: pdf-ingestion

- Intent: an uploaded PDF becomes pages, text and chunks.
- Steps: `prepare-pdf-source-upload` + upload a real public PDF → NOTIFY `pdf_ingestion_pending`.
- Acceptance: pdf pages rows, rendered page images in object storage, chunks, embeddings job swept (`sweep-pdf-embedding-jobs`).
- Cases: corrupt PDF → failed status visible, no infinite retry.
- Layer: backend entry (worker). Real data: a real public PDF. Priority: P1.

### Workflow: auto-tagging-backfill

- Intent: rules apply to existing content; a missed run retries when an AI connection connects (`ai_runtime_connection_connected`, `7f9ed5c6b`).
- Acceptance: queue rows drain; tags attached; billing per action. Layer: backend entry (worker) + fake AI provider from test composition. Priority: P1.

### Workflow: media-transcription

- Intent: audio/video transcribed once; failures stop retrying (`742dabd36`).
- Acceptance: transcript in object storage; failed job ends in terminal state after N attempts.
- Layer: backend entry + provider adapter replay (transcription API capture). Blockers: capture. Priority: P1.

### Workflow: named-entity-indexing

- Acceptance: extraction + resolution jobs drain; disabled beta switch → skipped (`7074eb21c`, `c751925e2`). Layer: backend entry (worker, fake AI). Priority: P2.

### Workflow: save-content-bulk-import

- Acceptance: each imported URL gets a processing row; partial failures reported per item. Layer: backend entry (worker). Priority: P1 (UI import starts it; the drain is backend-only).

### Workflow: chat-thread-indexing

- Acceptance: NOTIFY `memex_chat_thread_indexing` → thread chunks searchable. Layer: backend entry. Priority: P2.

### Workflow: model-catalog-refresh

- Layer: provider adapter replay (OpenRouter models list). Priority: P2.

### Workflow: user-data-migration (memex v1 → v2)

- Layer: backend entry; needs real v1 export (Oliver's own, read-only). Priority: P2. Blockers: v1 data source.

## x-sync and twitter-bot webhooks (server/src/features/x-sync, twitter-bot, twitter)

Surfaces: X → webhooks; settings UI for connecting
Stability: stable (rules in AGENTS.md files)

### Workflow: x-sync-webhook-crc-and-signature

- Steps: GET CRC challenge on Memex webhook and on `x-sync-webhook/<own_webhook_key>`; POST a likes event with valid/invalid signature.
- Acceptance: CRC response computed with the right secret (Memex vs user's own API secret); invalid signature → 401 no save; valid → saved tweet + processing row billed to the user.
- Layer: backend entry + provider adapter replay. Blockers: real X webhook captures. Priority: P1.

### Workflow: own-keys-never-fall-back

- Intent: a user with saved own X keys never uses Memex keys (`resolveUserXApiAccess`).
- Steps: user with unusable own keys triggers a sync.
- Acceptance: error reaches the user; replay shows zero requests with Memex's bearer token.
- Layer: backend entry + replay. Priority: P1.

### Workflow: x-sync-sweep

- Acceptance: idle-waker schedule wakes workers only if an enabled connection exists (`X_SYNC_SWEEP_ONLY_IF_SQL`). Layer: backend entry. Priority: P2.

### Workflow: twitter-bot-mention

- Steps: `twitter-bot-webhook` → `process-twitter-mention` with a real mention capture.
- Acceptance: mention saved for the linked account; unlinked author ignored. Layer: backend entry + replay. Blockers: capture. Priority: P2.

## Realtime change feed (migration 20261130120000_user_content_change_broadcasts.sql, client ContentChangesRealtimeService)

Surfaces: web/extension/mobile keep in sync through it (UI plans assert visible sync)
Stability: unstable — recent changes `6be50d09a`, `b2b5b8441`, `716dc44f2`, `3ab2d9370`, `21677a7c0`

### Workflow: change-broadcast-ids-only

- Intent: insert/update/delete of a user's content broadcasts ids (no content) on that user's topic.
- Steps: subscribe as A; save, retag, delete a page as A.
- Acceptance: events with entity ids and kinds, no title/body; replay after reconnect returns missed ids.
- Layer: backend entry (Realtime client). Priority: P1.

### Workflow: topic-authorization

- Steps: B subscribes to A's topic; B subscribes to A's `content_processing` topic by id (`21677a7c0`).
- Acceptance: join refused; no A events delivered.
- Layer: backend entry (crafted subscription). Priority: P0.

## migrations runner (server/scripts/database/migrate.mjs, memex_migrations.ledger)

Surfaces: operator command; launcher `prepare`; Railway `migrate` job
Stability: stable since the 2026-11-27 baseline

### Workflow: fresh-database-migrates

- Steps: empty Postgres in a private launcher home → `migrate.mjs --database-url <iso>`.
- Acceptance: every file in `server/database/migrations` (54 today) recorded in the ledger in order; schema fingerprint matches `schema-fingerprint.sql`; second run applies nothing.
- Cases: `--migrations-only` skips login provisioning; a failing migration rolls back its transaction and stops; DB migrated before the baseline → refusal message (line ~170).
- Layer: backend entry (operator command). Priority: P1.

### Workflow: concurrent-runners-serialize

- Acceptance: two runners at once → advisory lock `memex-self-hosted-migrations` serializes; ledger has no duplicates. Layer: backend entry. Priority: P2.

## native launcher and self-hosted server (server/launcher, server/src/features/self-hosting, server/src/runtime/core)

Surfaces: self-hosters, local dev, Railway
Stability: unstable — `72fec9f98` (core grouping, sleep when idle), `73d0921e5`, `6be50d09a`; `server/launcher/performance.mjs`, `self-hosting/{function-runtime,idle-waker,release-runtime,server}.ts` modified in the working tree today

### Workflow: start-and-health

- Steps: `cli.mjs start --home <private> --port-offset <N>`.
- Acceptance: every service ready (`/api/v1/auth/health`, object-storage `/healthz`, workers `/ping`, server `/healthz`, `/readyz`, `/version`, `/api/compatibility`); ports shifted by N; nothing bound on default ports.
- Cases: second stack with another offset runs alongside; `stop` frees ports.
- Layer: backend entry (process). Priority: P0 (every other test depends on it).

### Workflow: idle-sleep-and-wake

- Intent: with `MEMEX_IDLE_SLEEP_MINUTES`, idle services stop and the activator wakes them on the next request; Realtime sleeps fast with no clients (`MEMEX_REALTIME_IDLE_SLEEP_MINUTES`).
- Steps: start with 1-minute idle; wait; send a function request; open a Realtime client.
- Acceptance: services stopped while idle (status), first request succeeds after wake (no 5xx to the caller), Realtime wakes on subscribe.
- Cases: NOTIFY on an idle-waker channel (`pdf_ingestion_pending`, …) wakes workers; daily schedules fire.
- Layer: backend entry (process, real clock — slow; mark long). Priority: P1.

### Workflow: extension-pairing

- Intent: the extension pairs with a self-hosted server via code (`/api/auth/extension-pairing/code`, `/exchange`).
- Note: the user flow is in the extension plan; backend-only: code single-use, expiry, wrong code refused.
- Layer: backend entry. Priority: P1.

### Workflow: admin-routes-refuse-non-admin

- Steps: `/api/admin/*` without/with a normal session.
- Acceptance: 401/403; admin control passes. Layer: backend entry. Priority: P1.

### Workflow: release-update-check

- Intent: server update button flow (`release-runtime.ts`, `update-preferences-storage.ts`).
- Layer: provider adapter replay (release feed capture). Priority: P2. Stability: unstable (modified today).

## edge router (server/services/cloudflare/edge-router/src)

Surfaces: hosted `memex.garden` routing
Stability: stable; `legacy-api.ts` modified in the working tree today

### Workflow: gateway-routing

- Entry point(s): `fetchPublicGatewayRequest` (`src/index.ts`), already importable in Node (used by `oauth-linking.test.ts`).
- Acceptance: `/api/<fn>` → functions origin; well-known OAuth paths; legacy API paths map to current functions; unknown paths 404.
- Layer: backend entry in Node (a `workerd` host only if a binding needs it). Priority: P1.

### Workflow: viewer-proxy-isolation

- Intent: stored page viewer content cannot run script on the app origin (`291253542`, `e6628ff34`, `8ddc9ca38`).
- Acceptance: viewer responses served from the isolated origin with CSP/sandbox headers; app cookies not forwarded.
- Layer: backend entry. Priority: P0 (security).

## provider runtime (server/services/railway/provider-runtime)

Surfaces: AI runtime (Claude Code, Codex, Grok, Kimi, Qwen sessions) used by agent chat
Stability: unstable — subscription refresh/keep-alive work is uncommitted (`subscription-keep-alive-logic.ts`, `subscription-token-refresh.ts`, migration `20261208000000_claim_ai_runtime_subscription_refresh.sql`, untracked today)

### Workflow: subscription-token-refresh-claim

- Intent: exactly one runtime refreshes a subscription token; others reuse it.
- Acceptance: claim row single winner; refreshed credential stored encrypted; failure marks the connection disconnected and surfaces to the app (`7f9ed5c6b`).
- Layer: backend entry + provider adapter replay (OAuth refresh capture). Priority: P1 after the change lands.

### Workflow: execution-capacity-and-auth

- Acceptance: requests without the app's credential refused; capacity limit queues/refuses beyond N; allowed origins enforced (`f1d8bfd2b`).
- Layer: backend entry. Priority: P1.

### Workflow: raw-event-redaction

- Acceptance: tokens/keys in provider events redacted before storage (`security/raw-event-redaction.ts`).
- Layer: unit (stateless transform) with real captured event lines. Priority: P1.

### Workflow: adapter-process-replay

- Layer: provider adapter replay of CLI process output (process replay per boilerplate). Blockers: captures of each CLI's JSON stream; logins. Priority: P2.

## auth service (server/services/railway/auth)

Surfaces: sign-in UI (auth plan), extension session link, guest/demo sessions
Stability: stable (`a26748569`, `2c1822a47` callback hardening)

### Workflow: callback-requires-started-sign-in

- Steps: call the token callback without a matching started sign-in state.
- Acceptance: refused; no session created. Layer: backend entry (crafted). Priority: P0.

### Workflow: extension-session-link

- Acceptance: link token single-use, bound to the user, expires. Layer: backend entry. Priority: P1.

### Workflow: admin-users-endpoint-guarded

- Acceptance: `/api/v1/auth/admin/users` refuses without the service credential. Layer: backend entry. Priority: P0.

### Workflow: guest-and-demo-sessions

- Entry: `create-landing-demo-session`, `guest-sessions.mjs`, `cleanup-anonymous-users`.
- Acceptance: demo session limited to demo data; cleanup removes expired anonymous users and their data. Layer: backend entry. Priority: P2.

## railway-monitoring (server/src/features/railway-monitoring)

Surfaces: Railway → `railway-deployment-webhook`
Stability: stable

### Workflow: deployment-webhook-auth

- Acceptance: unsigned/wrong secret refused; valid capture recorded. Layer: backend entry. Blockers: capture. Priority: P2.

## Features with no backend-only workflow (covered by UI plans)

`annotations`, `books`, `kindle-clippings`, `onboarding`, `settings`, `users`
(profile, avatar, delete account — the UI plan should assert the deletion
breadth: rows, Qdrant points, object storage), `voice-input`, `youtube`,
`reddit`, `tiktok`, `instagram`, `facebook`, `linkedIn`, `rumble`,
`social-content`, `images` (upload), `favicon-fetcher`, `emoji-data`,
`feature-flags`, `blog`, `ai-chat`, `ai-model-catalog`, `query-tracking`
(search telemetry). Their provider adapters (social scrapers, transcripts) are
provider adapter replay candidates once captures exist; Facebook and Instagram
already have real captures in `common/src/features/testing/`.

---

## black-box-coverage.json fragment

Backend-only areas have no black-box workflow. If the manifest checks server
features, mark them not-applicable:

```json
{
    "features": {
        "agent-actions": {
            "status": "not-applicable",
            "reason": "Agent/API-only actions; covered by backend entry tests (coverage-plan/backend-only.md)."
        },
        "ai-billing": {
            "status": "not-applicable",
            "reason": "Server-side credit accounting; covered by backend entry tests."
        },
        "entitlements-webhooks": {
            "status": "not-applicable",
            "reason": "Stripe and RevenueCat webhooks have no UI; covered by backend entry tests with captured events."
        },
        "mcp-server": {
            "status": "not-applicable",
            "reason": "MCP protocol endpoints; consent screen is covered under auth. Protocol and storage covered by backend entry tests."
        },
        "content-processing": {
            "status": "unstable",
            "note": "Indexing resume and direct embedding changed 2026-12-07/08; backend entry tests after it settles."
        },
        "background-workers": {
            "status": "not-applicable",
            "reason": "Worker runners have no UI; covered by backend entry tests."
        },
        "self-hosting-launcher": {
            "status": "unstable",
            "note": "Sleep-when-idle and core grouping changed 2026-11/12; process-level backend tests."
        },
        "edge-router": {
            "status": "not-applicable",
            "reason": "Hosted gateway routing; covered by backend entry tests in Node."
        },
        "provider-runtime": {
            "status": "unstable",
            "note": "Subscription refresh work uncommitted on 2026-12-08."
        },
        "migrations": {
            "status": "not-applicable",
            "reason": "Operator command; covered by backend entry tests."
        },
        "realtime-change-feed": {
            "status": "unstable",
            "note": "Subscription lifecycle changed 2026-12; visible sync asserted in UI plans, topic auth in backend tests."
        },
        "public-api-sdk": {
            "status": "not-applicable",
            "reason": "No UI; covered by backend entry tests through memex-sdk."
        }
    }
}
```

## Shared fixtures these tests need (project-owned, under `server/src/features/testing/`)

- `stack-env.ts`: read an isolated launcher home → env for `setupBackendTest` and a `pg` pool (infra 2–3).
- `createIsolatedTestUser({ apiKey?, credits? })`: user + session + optional API key/credit lot through trusted paths; no global wipe (infra 1, 4).
- `callFunctionOverHttp(name, body, { session | apiKey | workerToken | origin })` (infra 5).
- `signStripeEvent(capture, secret)` and `revenueCatWebhookRequest(capture)` — sign/attach auth to real captures.
- Server re-export of `createExternalHttpReplay` + capture folders `server/src/features/<feature>/testing/captures/*.json` (infra 6–7).
- `waitForRow(sql, params, predicate, timeoutMs)` for worker/pipeline outcomes (infra 9).
- `subscribeRealtimeAs(user, topic)` (infra 10).
- `startIsolatedStack` / `stopIsolatedStack` from the harness agent (infra 12).
- `qdrantPointsFor(entityId)` direct Qdrant read for indexing assertions.

## Open questions for Oliver

1. Isolation model for backend tests: one launcher stack per Vitest worker
   (heavier, keeps `setupBackendTest`'s global wipe safe) or one shared stack
   with per-test users and no wipe (lighter, needs the wipe removed from the
   default path)? Recommendation: one stack per worker, since the stack is now
   Docker-free and the harness already reserves offsets 1000–1900.
2. Stripe and RevenueCat captures: may the round use a Stripe test-mode account
   (Stripe CLI) and RevenueCat sandbox webhooks to record real events, or
   should captures come only from production reads of your own account
   (redacted)?
3. Should the in-memory `mcp-server/oauth-linking.test.ts` stay as a protocol
   contract test after a stack-backed version exists, or be replaced?
4. Do the backend-only areas belong in `black-box-coverage.json` at all (as
   not-applicable), or only client feature folders?
