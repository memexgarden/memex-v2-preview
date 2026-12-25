# UI end-to-end tests

These rules bind everything under `testing/e2e/`: the web, extension and
native mobile black box suites. The [README](../../testing/e2e/README.md) says
how to run them. The [testing guide](testing.md) applies first.

The purpose of these suites is to verify real user workflows through the
visible application UI, so that the product can be refactored or rewritten
against them. Database and network evidence may strengthen a test, but never
replaces the UI interaction under test.

## Real data

- Expected titles, bodies, identities, metadata and search results come from a
  recorded real response, a real public web page or text that the app showed.
  Never invent them.
- The backend under test does not call external APIs, except in the
  [daily suite](#the-daily-black-box-suite). It answers from recordings, as
  [External APIs](testing.md#external-apis) says. A test still
  opens a real public web page in its browser when the workflow needs one.
- A missing recording or an unavailable page is a failure. Never invent a
  response, and never change an expectation to match invented data.
- Error texts in expectations are the app's real text, copied from an observed
  run (`trace.md`), never guessed.
- Use neutral, stable public pages, for example MDN reference pages. Never use
  politically charged content.
- Never write to production, and keep production data out of the repository.

## Isolation

- Run only against an isolated backend namespace (`pnpm run e2e:ns`) or the
  harness's own provisioning (`test:e2e:extension`). Never against the
  developer's stack (`.cache/native-backend`, port offsets 0 and 100), never
  with `db:reset`, `db:start`, `db:stop` or a bare `pnpm dev`.
- Never stop, restart, `--refresh` or destroy a namespace you did not start.
  One agent per namespace and per extension profile.
- Only a recording session and the [daily suite](#the-daily-black-box-suite)
  need provider keys. They reach a namespace only through
  `.cache/e2e/<ns>/provider-keys.env`. Never print, echo or commit a key;
  check a key by prefix or hash only.
- Nothing resets the database. Isolation comes from a fresh account per test
  (fixtures), so a scenario never depends on another scenario's data and
  never assumes an empty instance (seeded public rows exist: filter by id or
  diff before and after).
- Test builds set `MEMEX_DISABLE_SENTRY=1`; never report test errors to
  Memex's real Sentry.

## Scenario rules (black box)

1. The action under test goes through the UI. Never replace an add, save,
   search, tag, settings or other user action with an API, database or
   storage call.
2. Prerequisite setup lives in `testing/e2e/fixtures.ts` (or the extension and
   mobile fixtures) and goes through application APIs. Setup never performs
   the tested action or creates its outcome.
3. Scenarios import only `e2e`, `@e2e-dev/*`, the fixtures and
   `page-objects/`. Never import `client/`, `server/` or `common/`, and never
   call `fetch()` in scenarios or page objects.
4. One shared page object per screen in `page-objects/`. Locate controls only
   by role, label or accessible text (never CSS, XPath, test IDs or
   coordinates). Page objects never call `expect`; scenarios never query raw
   elements. A control without an accessible name gets one in the product
   (`aria-label`), not a workaround in the test.
5. Prove every persistent mutation twice: a visible assertion AND an
   action-scoped persisted-state assertion (by the id the action created, or
   a before/after probe). A toast, a 200, or a row that already existed is not
   proof. Database and API reads are post-action evidence only.
6. Only auth scenarios use sign-up, log-in and log-out UI. Other web scenarios
   start signed in with `signIn()`; extension `signed-in/` scenarios reuse the
   run's profile. Never extract or hand-restore tokens.
7. Wait for observable conditions (`expect.poll`, locator assertions), never
   fixed sleeps. Check the destination page before checking that old elements
   disappeared.
8. Each stable workflow covers its main path (plus reload when persistence
   matters), each user-visible input rule (one value per equivalence group and
   the boundary edges) and its user-facing failures. Leave timing races and
   permutations to integration and unit tests.
9. Shared files (`fixtures.ts`, shared page objects): add new exports or
   methods; never change or remove existing ones that other scenarios use.
10. A scenario that proves a product bug stays in the suite, marked with the
    runner's `fail`/`fixme` facility and the reason; never weaken it to pass.

## Coverage manifest

- `black-box-coverage.json` maps each `client/src/features/` folder to named
  workflows (`covered` with scenario paths, or `unstable` with `issue` and
  `note`), or to `not-applicable` with a reason. There is no `planned` status:
  an uncovered workflow is `unstable` with a note.
- Update it in the same change as the scenario and run
  `pnpm run check:black-box-coverage`.
- Server-only areas are not listed; they are covered by backend integration
  tests.

## Running

- [When to run which tests](testing.md#when-to-run-which-tests) says what to
  run. Select files by path or `--grep`. Do not use `pnpm run test:e2e` for
  this, because it builds into `dist/`.
- A workflow is done when each case passed alone after its last change and
  one clean batch of its feature folder passed.
- `pnpm run ui-e2e:check` has no errors in your files.
- Stop (`down`) your namespace when you finish. Watch memory: pause runs while
  `memory_pressure` shows less than 20 % free.

## Failure handling

Classify a failure before changing anything: product defect, scenario or page
object defect, fixture or source defect, environment defect, harness defect or
transient provider failure. Fix the root cause, rerun the case, then rerun its
feature folder. Do not retry blindly, bypass the UI, reset state speculatively
or weaken an assertion without proving the old one was wrong. A product fix
follows the bug-fix gate and is reported separately.

## The daily black box suite

`black-box-schedule.yml` runs the full suite each day on `main`, and on
request. It is not a check of a pull request or of the merge queue. The project
owns this workflow. `black-box-suite.yml` of the template is not used, because
it has no Memex backend.

Each group of `scripts/ci/black-box-groups.mjs` is one GitHub job with a test
backend of its own. `scripts/ci/run-black-box.mjs <group>` runs a group, also on
your computer. The `backend` group runs the backend tests that pull requests
leave out because they need a key. The same file lists what the suite leaves
out, and the report repeats that list.

- **Keys:** the secrets `E2E_OPENROUTER_API_KEY` and `E2E_STRIPE_SECRET_KEY`
  (test mode) go only to runs on `main`. A manual run on another branch has no
  keys, so the scenarios that need one fail. Before the upload, a key in a
  text report is replaced by `[key]`. Any other file with a key is deleted,
  and the group fails. The `backend` group also needs the Stripe command line
  tool: its backend gets the webhook secret of `stripe listen`.
- **Cost:** the suite does not start when the OpenRouter key has no spending
  limit or nothing left. The run summary shows the spend of the run and of a
  month at that rate. Other work with the same key at that time counts too.
- **Result:** the last jobs join the reports. They fail when a test failed, a
  group has no report, or a scenario file did not run. A failed full run opens
  or updates one issue with the label `black-box-failure`, and the next passed
  run closes it. A manual run of one group reports only in its own summary.
