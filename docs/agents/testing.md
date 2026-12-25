# Testing

Each requested functional change gets the tests that its risk calls for, and
each functional fix a focused regression, without a separate request. Questions
alone stay read-only. No file pairing or coverage quota applies; cosmetic
changes use visual checks.

For contributors and instance owners, cover each changed user workflow with
a focused black-box check during development. Reuse existing coverage or
add the missing outcome. Use [ui-e2e](../../.agents/skills/ui-e2e/README.md)
for visible workflows and the public interface for API behaviour. Run the
affected checks before handing over the change and again after relevant
edits. A blocked check leaves the outcome unverified. No separate scenario
approval is required. Publishing covers the local shipping checks.

[Fast mode](../../.agents/core/development/fast-mode.md) postpones new tests,
black box runs, coverage entries and `pnpm run check` for a prototype until
hardening. This includes the regression test for a fault in the prototype.

## Gate

1. Choose the tests [by risk](#choose-the-test-by-risk) as part of the change,
   and report the scenarios and edge cases they cover in the handoff. Update
   existing scenarios whose UI controls your change replaced or moved, keeping
   what they assert, and report them.
2. Never use synthetic data in expectations: assertions rest on real source
   data or captured real responses.
3. Run the tests that [When to run which tests](#when-to-run-which-tests) names.
4. Never point tests at the production database: the isolated suites create
   and delete accounts.
5. Never weaken production RLS, schema, interfaces or architecture to make a
   test pass. When a fix needs a broad change, stop and present options.
6. UI end-to-end tests (web, extension, native mobile) follow
   [their own rules](e2e-testing.md); how to run them
   and the backend integration fixture are in
   [`testing/e2e/README.md`](../../testing/e2e/README.md).

## When to run which tests

- During development run only the tests that the change adds or affects.
- The full suite is part of the pull request flow, not of feature work.
  [CI](ci.md) runs application and browser tests on ready pull requests and
  drafts labelled `remote-babysit`. To run them locally, use `pnpm run pr:check`.
- The UI end-to-end scenarios are not in that suite, except the small set of
  `test:browser`. Run the affected ones yourself.
- Outside that flow run a full suite only when the person asks. To repair a
  whole suite, follow the [test sweep guide](../../.agents/core/test-sweep/SKILL.md).
- The local review runs the native mobile suite when the app bundle or its
  fingerprint changed ([details](release-pipeline-mobile.md#local-mobile-review)).
- `:human` scripts, such as `test:ext:human`, are for people. Agents never run
  them.

## External APIs

No automated test calls an external API. This applies to unit, integration,
browser, black box and native tests, and to the backend that they start. Then a
test knows which output to expect, costs nothing and does not fail with the
provider.

- Answer each external call from a recorded real response, or from an injected
  test service. In a backend process use `createExternalHttpReplay` from
  [`external-http-replay.ts`](../../server/src/features/core/tests/external-http-replay.ts).
  For a running backend use the
  [fixture bundles](../../server/functions/_shared/test-fixtures/fixture-bundles.ts).
- No test backend reaches OpenRouter. In each E2E namespace the
  [fake OpenRouter](../../testing/e2e/fake-openrouter/preload.mjs) answers
  embeddings, Jev decisions, summaries, titles and agent chats with fixed
  output, and the key check and the model list with recorded responses. It
  accepts only `FAKE_OPENROUTER_KEY`, which a scenario types into the app. A
  real key never reaches a namespace, also not from `provider-keys.env`.
- The fixed output shows that the app works, not that a model answers well. Do
  not test the wording of an answer or the quality of a search with it. A
  request that the fake does not know gets an error and a `[fake-openrouter]`
  line in the log of the service. The CI jobs, the daily black box suite and
  `pnpm run test:e2e:full` fail when a log has such a line, also when each test
  passed. Add the answer in the same change.
- Record a response once from the real provider and remove private data and
  secrets. Never invent provider output that a test presents as real.
- A call without a recording fails the test. Never fall back to a live call.
- Some older tests still call live services. Do not add new ones. When you
  change such a test, convert it to a recording in the same change.
- [The daily black box suite](e2e-testing.md#the-daily-black-box-suite) on
  `main` gives a Stripe key in test mode to its backends. No check of a pull
  request gets this key, and the rules above stay for each new or changed test.

## Coverage policy and manifest

There is no quota for code coverage. Each stable user workflow needs a black box
scenario. `testing/e2e/black-box-coverage.json` lists the workflows, and the
[manifest rules](e2e-testing.md#coverage-manifest) say how to update it.

## A second test host

Memex has no second test host. Tests run on Node.

## Scope

- Applies to planning, writing, modifying, and running tests for the current portion of work.
- Tests are part of the normal development and planning flow: a plan for a functional change names the tests that its risk calls for.

## Choose the test by risk

Name the defect that can plausibly happen, the outcome that it breaks, and
the gap in the existing tests. Then take the cheapest layer that can show it:

- **Unit test:** stateless parsing, normalization, formatting, or ordering
  that needs no application and no database.
- **Logic test:** behavior of one `Logic` class. Follow
  [Testing logic classes](../for-agents-internal/testing-logic-classes.mdx).
- **Backend integration test:** access, persistence, jobs, and search against
  an isolated backend, through `createTestBackend()`.
- **UI end-to-end scenario:** a workflow that a user sees, in
  `testing/e2e/scenarios/`.

Do not add a test that restates a type, a constant, the implementation, or a
sequence of mock calls. No source file needs a test file beside it, and there
is no quota for code coverage.

## Assert the outcome

- Assert the result that matters: stored rows, events, what the user sees, a
  refused access, or the recovery after a failure. Read rows with a direct
  query, not with the Storage code that wrote them.
- Keep Logic, validation, Storage and events real. Only an outside service can
  have a test double, and only at its Service.
- Setup never does the tested action, and never writes the expected result.
- UI scenarios do not import application code, as the
  [UI end-to-end rules](e2e-testing.md) say, so that they still
  apply after a rewrite.
- For a bug, show that the test fails for the reported reason before the
  fix. A setup or start that fails is a blocked reproduction, not a
  reproduced bug.

## Functional bug fixes

A requested functional fix includes a focused regression without further
permission.

1. Reproduce at the cheapest layer that can show the bug. Reuse an existing
   case when possible. Add or correct the assertion before you fix the cause.
2. See the expected failure, fix the cause and rerun that case.
3. Check that a bounded mutation, such as a wrong expectation, fails. This
   shows only that the test is sensitive; proof of the bug needs the original
   failure.
4. Report the command, the selection, the revisions, the failure and the
   result. Report a startup, setup, capture or device problem separately as
   blocked proof.

## Required workflow

1. Make a list of all functional changes that happened in the completed portion of work.
2. For those functional changes, ask:
   - Which workflows and scenarios need test coverage?
   - Which edge cases matter for the changed behavior?
   - What are the acceptance criteria for each scenario?
3. Implement the tests that the risk calls for, following `docs/for-agents-internal/testing-logic-classes.mdx` for Logic classes. Existing scenarios broken by a UI change in this task are updated (preserving what they check) and reported.
4. Run the tests that were created or directly affected by the change.
5. Report the targeted test results.

## Subagent test execution

- When running tests, use subagents to keep main-thread context clean and fixes precise.
- First spawn one subagent to run each affected test suite at a high level and report only the failing files, failing test names, and likely shared failure patterns.
- If failures appear unrelated, spawn one subagent per failing test or failing test file to inspect and fix only that failure.
- If failures likely share one root cause, spawn one subagent to make the common fix first, rerun the affected suite, then spawn one subagent per remaining failing test or failing test file.
- Subagents must preserve the same test scope rules in this file: targeted tests during development, the full suite only in the pull request flow or when the person asks.

## Data-backed test requirement

- Data expectations MUST NEVER use synthetic data. Content assertions must be
  grounded in real source data or faithfully captured real responses with
  documented provenance. Never substitute fabricated titles, bodies, identities,
  or provider payloads to satisfy an assertion. Record unavailable sources or
  missing captures as failures instead. For UI E2E, follow the
  [real data rules](e2e-testing.md#real-data).
- Use isolated local fixtures. Keep production data out of the repository.

- If a scenario only updates in-memory UI state and does not read, write, transform, persist, upload, download, index, or fetch data, storage-backed assertions are optional.
- Any scenario involving data must include fixture-based tests that assert the resulting database and/or storage operations, not just returned values or called methods.
- Backend integration tests run against an isolated backend namespace (`pnpm run e2e:ns up <ns> --port-offset <N>`) through `createTestBackend()` in [`server/src/features/core/tests/api.ts`](../../server/src/features/core/tests/api.ts): fresh users per test, no database wipe.
- Use the testing toolkit's dedicated test service wrappers to inject expected service-class responses: backend tests should use [`TestBackendServiceOverrides` / `createTestBackendServices`](../../server/src/features/core/tests/test-services.ts), while app tests should use the relevant setup wrapper such as [`setupBackgroundTestServices`](../../client/src/features/core/live/services/background/test-background-services.ts) or [`setupContentScriptTestServices`](../../client/src/features/core/live/services/content-script/test-content-script-services.ts); do not replace these with ad hoc synthetic mocks.
- Cover the real persistence surface broadly: rows, relationships, metadata, stored objects, derived artifacts, indexes, embeddings, and cleanup paths as applicable to the workflow.

## Commands

Run commands from repo root unless noted.

- Extension:
  - `pnpm run dev:ext`
  - `pnpm run build:ext`
  - `pnpm run lint:ext`
  - `pnpm run check:ext`
  - `pnpm run check:ext:tests`
  - `pnpm run test:ext`
- Backend:
  - `pnpm run dev:backend`
  - `pnpm run lint:backend`
  - `pnpm run check:backend`
  - `pnpm run check:backend:tests`
  - `pnpm run test:backend`
- Mobile:
  - `pnpm run lint:mobile`
  - `pnpm run check:mobile`
  - `pnpm run check:mobile:tests`
  - `pnpm run test:mobile`
- Common:
  - `pnpm run lint:common`
  - `pnpm run check:common`
  - `pnpm run check:common:tests`
  - `pnpm run test:common`
- Database:
  - `pnpm run db:start`
  - `pnpm run db:reset`
  - `pnpm run gen:database:types`
- Isolated test backends and UI end-to-end tests (details in `testing/e2e/README.md`):
  - `pnpm run e2e:ns up|down|destroy|status|env|list <ns> [--port-offset <N>]`
  - `pnpm run e2e:ns run <ns> <scenario files>`
  - `pnpm run test:e2e:extension` / `pnpm run test:e2e:extension:rerun [<files>]`
  - `pnpm exec e2e run --config e2e.mobile.config.ts <files>` (native mobile, env in the README)
  - `cd server && MEMEX_TEST_NAMESPACE=<ns> pnpm exec vitest run <file>` (backend integration)
  - `pnpm run ui-e2e:check`, `pnpm run check:black-box-coverage`

## Guardrails

- The suite commands (`test:ext`, `test:backend`, `test:mobile`) require a local backend. Never run them pointing to production.
- The isolated suites (`e2e:ns`, `test:e2e:extension`, `createTestBackend()`) run only against their own namespace under `.cache/e2e/`, never against the developer's stack, and isolate tests with fresh accounts instead of a wipe.
- Do not weaken production RLS, schema constraints, public interfaces, or architecture to make tests pass.
- Prefer fixing fixtures, harness setup, mocks, or narrow implementation bugs before considering broader production changes.
- If a failing test appears to require a broad design change, stop and present the smallest viable options, tradeoffs, and a recommendation.

## Test-Fixing Boundaries

- Do not make architectural changes, broad refactors, or production design changes just to make tests or test suites pass without explicit deliberation and confirmation from the user.
- When a failing test appears to require a larger architectural change, stop and present the smallest viable options, the tradeoffs, and a recommendation before proceeding.
- Prefer fixing the test setup, fixtures, harness, mocks, or narrow implementation bugs before considering broader structural changes.
- Do not treat "the tests pass" as sufficient justification for changing system boundaries, public interfaces, or dependency structure.

## Rendering benchmark

Memex registers the offline demo dashboard in `testing/performance.project.mjs`
on the template runner in `testing/performance/`. The registration builds the
web bundle with the captured demo library
(`testing/search-evals/speed/dashboard-render/bundle.mjs`), serves it with Vite
preview on localhost and runs the journey: open the dashboard, expand and
collapse a result card, scroll the card out of the virtual list and back. Each
width (1280 and 390 px) runs five times. The template section
[Rendering benchmark](https://github.com/memexgarden/vibecoding-boilerplate/blob/main/docs/agents/testing.md#rendering-benchmark)
describes the fields and the runner.

- Automatic local runs are on. `pr:ship`, `pr:push` and `ci:all-checks` run
  `pnpm run ci:local:project`, and `pr:check` runs the benchmark part of it. It
  measures only when a rendering input changed since the merge base with `origin/main` (or the base
  of `pr:check`), and it reuses `.cache/render-benchmark/passed.json` while
  the inputs are the same.
- Hosted runs are on. The "Rendering benchmark" job of `ci.yml` runs on GitHub's
  Ubuntu 24.04 when a pull request in [CI](ci.md) changes a rendering input.
  Its `REVIEW` flags are notes, until about a week of ordinary pull requests
  has shown that unchanged code gives none.
- A phase ends when the page has settled: no open request, no render work of
  React, and no commit or row measurement for 250 ms. The scroll phase settles
  after each of its 15 steps. The journey also delivers the load events of
  images one at a time. Without this, image loads and the next page of results
  fell into different phases on each run. In 25 hosted sessions the mounts,
  unmounts and row remounts were identical, and one session measured fewer
  rows. Commits, layouts and style recalculations still differ a little between
  runs, and more on a busy machine.
- A step may take 90 seconds. A busy machine, or a network change
  such as a new container or VPN connection, can make a local run invalid.
- Install Chromium with `pnpm exec playwright install --only-shell chromium`.
  `pnpm run benchmark` measures and compares now. `pnpm run benchmark:update`
  writes `testing/performance.project.baseline.json`.

The committed baseline holds the medians of the compared work counts and the
dataset, journey version, browser, widths, repeats, phases and metrics. Update
it only for a reviewed performance change, a new demo library or journey, or an
incompatible browser update, and commit the reason. A missing or incompatible
baseline, an invalid run and a layout error fail the check. Timings, paints and
frames are diagnostics in the evidence, because they vary between machines.

A median more than 20% above the baseline, or new work where the baseline has
zero, prints a `REVIEW` line. It does not fail the check and needs no approval.
Report each `REVIEW` line in the thread. Only set `RENDER_BENCHMARK=skip` with
`RENDER_SKIP_REASON` if the operator asks, and report the skip.
