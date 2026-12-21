# UI end-to-end testing

The rules are in [AGENTS.md](AGENTS.md). This file says how things work and
how to run them.

What lives here:

| Path                                                                       | What                                                                          |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `scenarios/<feature>/<workflow>.e2e.ts`                                    | Web black-box scenarios (`@e2e-dev/web`)                                      |
| `scenarios/extension/{fresh-install,signed-in}/`                           | Extension scenarios (headless Chrome with the built extension)                |
| `mobile/<feature>/<workflow>.e2e.ts`                                       | Native mobile scenarios (`@e2e-dev/mobile`, iOS simulator)                    |
| `page-objects/`                                                            | One page object per screen (`page-objects/mobile/` for native screens)        |
| `fixtures.ts`                                                              | Prerequisite setup and read-only probes for the web and mobile suites         |
| `extension/`                                                               | Extension harness: Chrome provider, fixtures, helpers, `prepare.ts`, `run.ts` |
| `mobile/fixtures.ts`, `mobile/local-device-provider.ts`, `mobile/scripts/` | Native mobile harness                                                         |
| `scripts/backend-namespace.mjs`                                            | Isolated backend namespaces (`pnpm run e2e:ns`)                               |
| `black-box-coverage.json`, `coverage-plan/`                                | Coverage manifest and the per-area plans                                      |
| `project.ts`                                                               | Picks the target (namespace, explicit URLs, or PGlite)                        |

The runner is [`e2e`](https://www.npmjs.com/package/e2e) with `@e2e-dev/web`
and `@e2e-dev/mobile`. Its docs are in `node_modules/e2e/docs`. Install its
Chromium once with `pnpm run test:e2e:install`.

## Full local run

```sh
pnpm run test:e2e:full                 # everything; mobile only when it changed
pnpm run test:e2e:full --mobile        # force the mobile phase (--no-mobile: skip it)
pnpm run test:e2e:full --mobile-check  # only print the mobile decision
pnpm run test:e2e:full --max-browsers 8 --keep-up
```

`testing/e2e/scripts/run-full.mjs` does, in order:

1. Setup: `e2e:ns build`, then at once the client, mobile and `scripts/`
   unit tests and every namespace: `harness` 1000, `library` 1100, `backend`
   1300, `content` 1400, `ai` 1500, `idle` 1800 (idle sleep after 1 minute),
   `extension` 1900, `nostripe` 3600 (no Stripe key). A missing namespace is
   created, with `provider-keys.env` copied from the repo's env files as
   below. A running namespace is refreshed; a stopped one, or one started
   with another launcher, namespace tool, `provider-keys.env` or `.env` base
   part (hash in `<home>/full-run.json`), gets `down` + `up`. A schema change
   still needs `destroy` by hand. The extension is rebuilt only when the web
   part or the namespace's origin or key changed.
2. Main phase: each job starts as soon as its own namespace is ready, capped
   at `--max-browsers` headless browsers (default 8, `E2E_FULL_MAX_BROWSERS`;
   the backend job holds 2 of them for its 4 vitest workers):
   web groups `content` (save-outbox and the social and import folders),
   `library` (content-viewer, dashboard, search, views), `harness` (account,
   settings, notes, sharing), each with 2 workers, and `ai` with 1; the
   extension suite (fresh-install plus 4 signed-in shards); the backend
   integration files on `backend`; idle sleep on `idle`; the Stripe-free test
   on `nostripe`. A new scenario folder must be added to a group in the
   script, which refuses to start otherwise.
3. Mobile phase, after the main phase, only when a file the native app, its
   shell JavaScript or the mobile tests read changed since the last
   successful mobile run (`.cache/e2e/mobile-last-run.json`: commit and the
   blob id of each input). Inputs: `client/touchpoints/mobile/**` (not docs,
   store listings, lint/type/test config), `testing/e2e/mobile/**`,
   `testing/e2e/page-objects/mobile/**` and the files the shell bundle
   imports from `client/src` and `common/src` (followed through the Metro
   aliases). Web-only changes do not count: the app loads the web app from
   the namespace. It boots the Android emulator, then iOS gets a full build
   for native changes (plugins, assets, `app.config.ts`, `package.json`), a
   `--swap-bundle` for shell changes or a recreated namespace, else nothing;
   Android is rebuilt for any app change. Then `run-parallel.mjs` runs
   Android on `mobile2`, stops the emulator, and runs iOS on one simulator
   against `mobile`: one device at a time, because two simulators, or one
   next to the emulator, keep the CPU at 0 % idle and fail tests that pass
   alone (`E2E_FULL_IOS_SIMULATORS`, `E2E_FULL_ANDROID_SERIAL`,
   `E2E_FULL_ANDROID_AVD` override the devices).
4. Afterwards it stops the namespaces it started (`--keep-up` keeps them) and
   prints a table: step, seconds, status, passed/failed/skipped and the path
   of each summary, with wall time, peak load and lowest free memory. Logs
   and the summary are in `.cache/e2e/full-run/<time>/`; web reports in
   `testing/e2e/.artifacts/full-<namespace>/`. The exit code is 1 when any
   step failed. Ctrl-C stops every step's process group, the emulator and
   the device daemons.

Measured 2026-12-08 without mobile: the main phase took about 230 s at a
1-minute load of 15–20 on a 12-core Mac.

## Backend namespaces

A namespace is a full native-launcher stack (Postgres, PostgREST, Realtime,
Qdrant, object storage, core with auth, storage, functions and the self-hosted
web server, gateway, workers, provider runtime) with its own home in
`.cache/e2e/<ns>`, its own ports and its own copy of the runtime and web
builds. Program binaries are read from `.cache/native-backend/programs`. A
namespace never touches the developer's stack or `dist/`.

```sh
pnpm run e2e:ns up <ns> --port-offset <N>   # create on first use, then start (and seed)
pnpm run e2e:ns status <ns>                 # launcher status of each service
pnpm run e2e:ns seed <ns> [--reseed]        # seed (or recreate) reusable test accounts
pnpm run e2e:ns env <ns>                    # URLs, log folder, credentials file (JSON, no secrets)
pnpm run e2e:ns run <ns> <files or folder>  # or --grep "<title>"; output in testing/e2e/.artifacts/<ns>
pnpm run e2e:ns down <ns>                   # stop, keep data (next up ~15 s)
pnpm run e2e:ns destroy <ns>                # stop and delete the home
pnpm run e2e:ns list                        # namespaces and their offsets
```

- The first `up` builds the shared bundles into `.cache/e2e/_build` (3–4 min)
  and prepares Postgres (migrations and seed).
- After a product code change: `pnpm run e2e:ns build`, then
  `pnpm run e2e:ns refresh <ns>` (no `down` needed). A schema change needs
  `destroy` + `up`; a change in `server/launcher/` needs `down` + `up` (the
  launcher runs from the repository).
- `E2E_NAMESPACE=<ns> pnpm exec e2e run --output testing/e2e/.artifacts/<ns> <files>`
  is the same run by hand. `E2E_BASE_URL` + `E2E_API_URL` + `E2E_ENV_FILE`
  target any other stack. Without either, `project.ts` falls back to the
  in-process PGlite app in `pglite/`, where the account fixtures do not work.
- Several runs at once are fine, on different namespaces or the same one, as
  long as each uses its own `--output` folder.
- Web test workers: `pnpm run e2e:ns run <ns> --workers 2 <files or folder>`
  passes the runner's `--workers` (the config stays at 1). Two workers on one
  namespace are safe: every test makes its own account, seeded accounts are
  only read, and dashboard state lives in each browser's own storage.

### Builds and refresh

The build has two parts: `runtime` (runtime and function bundles, from
`server/`, `common/` and the build scripts) and `web` (the self-hosted web app,
from `client/` without `client/touchpoints/mobile`, and `common/`). `build`
hashes each part's inputs (git blob ids of tracked files, contents of modified
and untracked files, `client/.env*`, the env variables the build reads, the
Node version; test files and vitest configs do not count) and rebuilds only a
part whose hash changed. Each finished part lands in its own folder under
`.cache/e2e/_build/parts/` and never changes afterwards; `state.json` names the
current one.

```sh
pnpm run e2e:ns build            # only changed parts (a few seconds when nothing changed)
pnpm run e2e:ns build --web      # force the web part (--server: the runtime part)
pnpm run e2e:ns build --rebuild  # force both
pnpm run e2e:ns refresh <ns>     # copy newer parts into a running or stopped namespace
```

- One build runs at a time (`.cache/e2e/_build.lock`). A caller that waited
  for the lock rebuilds only what is still out of date; with `--rebuild`,
  `--web` or `--server` it reuses a build of that part that started after its
  own request.
- `refresh` and `up` copy from the finished part folders without taking the
  lock, so they never wait for another agent's build. `up --refresh` and
  `refresh --refresh` copy every part again.
- A new web part is swapped in without a restart (the web server reads files
  per request). A new runtime part restarts only `core`, `workers` and
  `provider-runtime`, and only those that run; Postgres, Qdrant, Realtime,
  REST, object storage and the gateway keep running.

Measured 2026-12-08: a build with no change 0.3 s (before: 140–240 s), a
web-only change 14 s, `refresh` of a web part 0.7 s with no restart, `refresh`
of a runtime part 19 s, against 60 s for `down` + `up --refresh`.

### Ports

`--port-offset N` is a multiple of 100, at least 200 (0 and 100 are the
developer's stack); `up` refuses an offset another namespace owns or a busy
port. The web app and the API share one origin, `http://localhost:<3210+N>`;
the gateway is `http://127.0.0.1:<54321+N>`. Others: Postgres 54322+N, auth
9999+N, PostgREST 3050+N, Realtime 4080+N (internal 4050+N), Qdrant 6333+N,
object storage 7070+N, storage 8083+N, workers 8082+N, functions 18081+N and
8085+N, provider runtime 18084+N.

### Env, provider keys and secrets

Every namespace `.env` sets `MEMEX_LAUNCHER_ISOLATED_ENV=true`: the launcher
reads no repo env file (`server/.env.local`, `server/services/local/.env`, …)
and the workers get the namespace home as `MEMEX_BACKEND_REPO_ROOT`. The
effective env is launcher defaults < `<home>/.env` (fresh secrets and the
overrides block) < `<home>/provider-keys.env`. `up` also writes
`generated-secrets.env` (for example the per-namespace
`OPENROUTER_KEY_ENCRYPTION_KEY` used to store connected provider keys).

Provider keys go into `.cache/e2e/<ns>/provider-keys.env`, one `KEY=value` per
line, copied without printing:

```sh
NS=<ns>; F=.cache/e2e/$NS/provider-keys.env; touch $F; chmod 600 $F
grep '^STRIPE_SECRET_KEY=' server/.env.local >> $F                  # needed by every namespace
grep '^OPENROUTER_API_KEY=' server/.env.external-apis.local >> $F   # saving pages, indexing, AI
pnpm run e2e:ns down $NS && pnpm run e2e:ns up $NS --port-offset <N>
```

- `STRIPE_SECRET_KEY` (test mode, check the `sk_test_` prefix only) is needed
  for account creation: `initialize-user` asks Stripe for every new account.
- `OPENROUTER_API_KEY` is needed by any scenario that saves a page by URL
  (page content validation) or needs indexing, search or AI.
- Live AI scenarios type a key into the app's connect form; they read it from
  `E2E_OPENROUTER_API_KEY` in the same file (`providerApiKey()`).
- Social providers run `MEMEX_SOCIAL_PROVIDER_MODE=disabled` unless the file
  sets a mode and its key. Stripe webhooks: put the `whsec_…` from
  `stripe listen` there as `STRIPE_WEBHOOK_SECRET`.
- Check a key by hash, never by value (for example the `env` in
  `state/pids/core.watchdog.json`).

### Seeded test accounts

When `STRIPE_SECRET_KEY` and `OPENROUTER_API_KEY` are present in
`provider-keys.env`, `e2e:ns up` seeds a small set of reusable accounts once
per namespace (`testing/e2e/seed-catalog.json` via
`testing/e2e/scripts/seed-namespace.mjs`), saving real public pages through the
app's own APIs and writing credentials and IDs to `.cache/e2e/<ns>/seed.json`
(mode `0600`). Subsequent `up` runs skip seeding once the catalog hash matches.

- Seed an already-running namespace (e.g. after adding `provider-keys.env`):
  `pnpm run e2e:ns seed <ns>`
- Recreate all seeded accounts from scratch:
  `pnpm run e2e:ns seed <ns> --reseed` (or `e2e:ns up <ns> --reseed`)
- Skip seeding during `up`: `pnpm run e2e:ns up <ns> --no-seed`
- `up` and `seed` seed every preset, including those marked `"lazy": true`
  (such as `libraryPdf` and `librarySixteen`), so no test spends its timeout
  on seeding. A preset missing from `seed.json` (for example after
  `up --no-seed`) still seeds on first use under `.cache/e2e/<ns>/seed.lock`.

### Sentry

The namespace web build and the extension test build set
`MEMEX_DISABLE_SENTRY=1`, which aliases `@sentry/browser` to a no-op package
(`client/build-config/aliases.ts`), so production-mode test builds never
report to Memex's Sentry. The extension's Chrome also maps `*.sentry.io` to
nothing.

### RAM

Measured on a 32 GB Mac next to the dev stack: one idle namespace takes
0.8–1.1 GB, one under a run 1.2–1.7 GB, one `e2e run` with one worker about
1.2 GB. Up to 8 namespaces with one run each fit; past that the CPU is the
limit. `down` a namespace you are not using. A second web worker adds about
0.5–0.6 GB on the runner side (worker process ~0.2 GB, its headless Chromium
~0.3 GB, video encoder ~0.1 GB); two workers measured 1.3 GB in total.

## Web scenarios

```ts
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
```

Model new scenarios on `scenarios/auth/session.e2e.ts`.

Fixtures (`fixtures.ts`):

- `accounts.create()` makes a fresh confirmed account past onboarding (lands
  on `/dashboard`); `accounts.create({ state: 'new' })` one before onboarding.
  On disposable `E2E_NAMESPACE` stacks, random test accounts are kept until the
  namespace is destroyed (set `E2E_DELETE_ACCOUNTS=1` to delete them); accounts
  created with an explicit fixed `email` (such as `E2E_ADMIN_EMAIL`) and
  accounts on external `E2E_BASE_URL` stacks are always deleted in teardown.
- `accounts.seeded(preset)` (or `seededAccount(preset)`) returns a shared
  read-only seeded account and its pre-built pages, tags and views for
  read-only scenarios. Never mutate a seeded account in a test.
- `accounts.copy(preset, options)` (or `copyAccount(preset, options)`) creates
  a fresh account and copies library rows (and optionally tags) from a seeded
  preset without re-fetching URLs, then drains the namespace's
  `qdrant-search-sync` worker so search sees the copied pages immediately.
- `accounts.planned()` gives credentials for an account the test creates
  through the sign-up UI.
- `signIn(app, browser, account)` starts the browser signed in, before the
  first `app.open`. Only auth scenarios use the sign-in UI.
- Read-only probes for the persisted-state assertion:
  `backend.rows(account, table, filter)` (rows as that user sees them),
  `accounts.find(email)`, `backend.canSignIn(account)`, `serviceRows()` for
  tables without a per-user read policy, and readers such as
  `readChatThread()` and `readUserSettings()`.
- Prerequisite helpers through application APIs, never for the action under
  test: `savePage()` / `savePages()` (real public URLs), `tagContent()`,
  `createView()`, `addNote()`, `enablePrivateBetaFeature()`,
  `markOnboardingComplete()` and others. Add a new one as a new export.

Nothing resets the database, so a new account is the isolation. A new
account's reads can include seeded public rows: filter by id or compare before
and after.

When a run fails, `testing/e2e/.artifacts/<ns>/results/<test>/trace.md` lists
the steps, the controls on screen and the observed text; it is also the way to
find accessible names and real error texts. `pnpm run ui-e2e:check`
typechecks fixtures, page objects and scenarios.

## Extension scenarios

```sh
pnpm run test:e2e:extension          # namespace `extension` (offset 1900): up, build, run, down
pnpm run test:e2e:extension:rerun    # same, reusing the extension build
pnpm run test:e2e:extension:rerun scenarios/extension/signed-in/save-page.e2e.ts
E2E_EXTENSION_NAMESPACE=<ns> E2E_EXTENSION_PORT_OFFSET=<N> pnpm run test:e2e:extension
pnpm exec tsc --noEmit --project testing/e2e/extension/tsconfig.json
```

Switches: `E2E_EXTENSION_KEEP_BACKEND=1` (no `down` at the end),
`E2E_EXTENSION_KEEP_PROFILE=1` (keep the shared profile and its account),
`E2E_EXTENSION_HEADED=1`, `E2E_EXTENSION_CHROME=<path>`,
`E2E_EXTENSION_USER_AGENT=<desktop Chrome user agent>` (required by the x.com
scenarios: x.com answers the default "HeadlessChrome" user agent with an HTTP
error). To iterate against a
running namespace: `E2E_EXTENSION_PROFILE=shared pnpm exec e2e run --config
testing/e2e/extension.config.ts <file>`.

- `extension/prepare.ts` starts the namespace (unseeded) and links
  `.cache/e2e/<ns>/extension` to a cached or new `build:ext` for its origin
  ([build cache, UI evidence](ui-evidence.md)).
- `extension/chrome-provider.ts` launches Playwright's Chrome for Testing
  (new headless runs MV3 extensions) with the build loaded, a namespace
  profile and a DevTools port, waits for the service worker and hands the
  CDP endpoint to the runner. Extension ID `jafcdndekgfbdajgmkiogbjackacckdp`.
- Profiles: `fresh-install/` wipes the profile before each attempt (a newly
  installed, signed-out extension); `signed-in/` keeps one profile for the
  run, signed in once through the extension's own sign-in screen. One worker
  per namespace.
- Fixtures (`extension/fixtures.ts`): `signedInExtension`, `extensionUser`,
  `extensionDb.query()` (read-only transaction on the namespace database),
  and `extension` helpers: `openWebsite()` (waits until the in-page UI is
  ready and stable), `inPage()` (a locator on `#memex-in-page-ui-host`;
  role, label and text queries on it search its open shadow root),
  `openPage()` / `openOptions()` for `chrome-extension://` pages,
  `serviceWorker()`.
- The headless browser has no toolbar: use the in-page UI, the keyboard
  shortcuts (Alt+N notes, Alt+S save, Alt+T tag, Alt+F search, Alt+K ask AI)
  or `openOptions()`. Never reload the extension. Use a different real page
  per scenario, because `signed-in/` shares one account.
- Output: `testing/e2e/.artifacts/extension-<ns>-<fresh|shared>/`; Chrome
  logs in `.cache/e2e/<ns>/chrome-<mode>.log`.

## Native mobile scenarios

```sh
pnpm run e2e:ns up <ns> --port-offset <N>
node testing/e2e/mobile/scripts/build-app.mjs <ns> ios       # Release build → .cache/e2e/<ns>-app/ios/Memex.app
node testing/e2e/mobile/scripts/build-app.mjs <ns> android   # → .cache/e2e/<ns>-app/android/memex.apk
# iOS shards (one per simulator) and Android at once, each platform on its own namespace:
node testing/e2e/mobile/scripts/run-parallel.mjs \
  --ios <ns>:<udid>,<udid> --android <ns2>:emulator-5556 --android-avd <avd> [paths or e2e flags]
```

One device by hand instead:

```sh
export E2E_NAMESPACE=<ns> E2E_MOBILE_PLATFORM=ios \
  E2E_MOBILE_PROVIDER=testing/e2e/mobile/local-device-provider.ts \
  E2E_MOBILE_APP_ID=garden.memex.go.main \
  E2E_MOBILE_APP_PATH=$PWD/.cache/e2e/<ns>-app/ios/Memex.app \
  E2E_MOBILE_DEVICE_ID=<simulator UDID>
pnpm exec e2e run --config e2e.mobile.config.ts \
  --output testing/e2e/.artifacts/mobile-<ns> testing/e2e/mobile/<path>
pnpm exec agent-device daemon stop   # afterwards
```

- `build-app.mjs` runs `expo run:ios --configuration Release` with the
  `local-backend` profile and bakes the namespace origin and publishable key
  in as the app's default instance. It never publishes or uploads. iOS builds
  use their own DerivedData per namespace (`.cache/e2e/<ns>-app/ios-derived-data`)
  and never clean it; Xcode jobs: `--jobs N` or `MEMEX_MOBILE_BUILD_JOBS`
  (default 6).
- When to rebuild: the app loads the dashboard, `/auth`, `/mobile-saved-page/`,
  `/mobile-sidebar/` and `/sidebar-runtime/*` from the namespace origin, so a
  web-only change needs `pnpm run e2e:ns build --rebuild` and a namespace
  refresh, not an app build. A change in the shell's JavaScript
  (`client/touchpoints/mobile/src`, shared code it imports) or a new namespace
  on iOS: `build-app.mjs <ns> ios --swap-bundle [<from-ns>]` (~20 s: rebundles
  `main.jsbundle` and `EXConstants.bundle/app.config`, the only files with
  namespace values, and re-signs). Native changes (modules, plugins,
  `app.config.ts` native fields, the share extension): a full build.
- `run-parallel.mjs` gives every device its own agent-device daemon
  (`E2E_MOBILE_AGENT_DEVICE_STATE_ROOT`), splits iOS with `--shard i/n`,
  writes to `testing/e2e/.artifacts/mobile-<ns>-<platform>[-<i>of<n>]/` and
  stops its daemons and the emulator it booted. Use an AVD of its own without
  the Play Store for `--android-avd`, booted once before (its first boot keeps
  the package manager busy and installs fail).
- Sound: emulators start with `-no-audio`; the provider turns keyboard clicks
  off on every simulator it leases (see `muteSimulator`).
- `local-device-provider.ts` leases the simulator with that UDID through
  the agent-device daemon, boots it when it was shut down and shuts it down
  again afterwards; an already booted simulator is left alone. Use a
  simulator nobody else is using.
- Use `pnpm exec e2e run`, not `pnpm run test:e2e:mobile -- …` (pnpm passes
  the `--` on).
- Fixtures (`mobile/fixtures.ts`): the shared `accounts` and `backend`,
  `freshInstall(app, device)`, `launchSignedIn(...)` (sign-in through the
  app's own page) and `savePage()`. Page objects in `page-objects/mobile/`.
- WebView content is reachable by role and label; a page WebView is
  `device.locator('role=webview label="<document title>"')`.

## Backend integration tests

Server tests use the same namespaces. `createTestBackend()`
(`server/src/features/core/tests/api.ts`) attaches to a running namespace,
makes fresh confirmed users per test and deletes them in `close()`. It never
wipes the database (do not use the legacy `setupBackendTest`).

```sh
pnpm run e2e:ns up backend --port-offset <N>
cd server && MEMEX_TEST_NAMESPACE=backend pnpm exec vitest run <path/to/file.test.ts>
```

```ts
const backend = await createTestBackend()
onTestFinished(() => backend.close())
const alice = await backend.createUser() // alice.client: supabase-js with RLS
await backend.callFunction('get-view', { as: alice, body: { viewId } })
await backend.db.query('select ...', [alice.id]) // assertions only
await backend.waitFor(async () => row ?? null, { description, timeoutMs })
```

It also offers `serviceClient`, `subscribe()` (Realtime), `qdrantPoints()`
and `createExternalHttpReplay` for replaying captured provider responses. The
fixture refuses the developer's stack, offsets below 200 and non-loopback
URLs. Name files; never run the whole server suite.

## Coverage manifest

`black-box-coverage.json` maps each `client/src/features/` folder to named
workflows (`covered` with scenario paths under `testing/e2e/scenarios/`, or
`unstable` with `issue` and `note`), or to `not-applicable` with a reason.
`pnpm run check:black-box-coverage` validates it:
invalid entries and missing scenario files fail, uncovered and `unstable`
items warn. `coverage-plan/<area>.md` lists each area's workflows, scenarios
and priorities.
