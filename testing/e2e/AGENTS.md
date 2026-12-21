# UI End-to-End Testing Instructions

These rules bind everything under `testing/e2e/`: the web, extension and
native mobile black-box suites. How to run things is
in [README.md](README.md). The testing gate in the root `AGENTS.md` and
[`docs/agents/testing.md`](../../docs/agents/testing.md)
apply first.

The purpose of these suites is to verify real user workflows through the
visible application UI, so that the product can be refactored or rewritten
against them. Database and network evidence may strengthen a test, but never
replaces the UI interaction under test.

## Real data (non-negotiable)

- Data expectations MUST NEVER use synthetic data. Expected titles, bodies,
  identities, metadata and search results come from the real source: a real
  public web page, the live page's `title`, or the app's observed text.
- Live E2E runs use live upstream services and real web pages: no provider
  replay fixtures, fabricated host pages or seeded content outcomes. Recorded
  real responses belong in backend integration tests (replay), not live E2E.
- An unavailable source or provider is a recorded failure, never permission to
  invent a response or change an expectation to match invented data.
- Error texts in expectations are the app's real text, copied from an observed
  run (`trace.md`), never guessed.
- Test content is never politically charged. Use neutral, stable public pages
  (for example MDN reference pages).
- Never write to production. Never point a suite at the production database.
- Use isolated local fixtures. Keep production data out of the repository.

## Isolation

- Run only against an isolated backend namespace (`pnpm run e2e:ns`) or the
  harness's own provisioning (`test:e2e:extension`). Never against the
  developer's stack (`.cache/native-backend`, port offsets 0 and 100), never
  with `db:reset`, `db:start`, `db:stop` or a bare `pnpm dev`.
- Never stop, restart, `--refresh` or destroy a namespace you did not start.
  One agent per namespace and per extension profile.
- Provider keys reach a namespace only through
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

- Run only the files this change created or affected, by path or `--grep`.
  Never the whole suite unless the person asks and confirms again; never
  `pnpm run test:e2e` (it builds into `dist/`).
- Never run `:human` scripts.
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
