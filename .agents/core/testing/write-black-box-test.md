# Write a black box test

Read "Black box tests" in `docs/agents/testing.md`. Keep the tests apart
from internal code, so a rewrite can run against the suite. Scenarios go in
`testing/e2e/scenarios/`, page objects in `testing/e2e/page-objects/` and
setup in `testing/e2e/fixtures.ts`. Root `e2e.config.ts` forwards to
`testing/e2e/e2e.config.ts`. Keep specialized build checks in
`client/src/features/core/tests/browser/`, and do not repeat their cases.

## Define the user-visible specification

Describe success, persistence after reopen, each input group and its boundaries,
invalid input, session loss, refusal and connection recovery. Ask about unclear
rules. Bug fixes need no extra opt-in. Leave races and redundant combinations
to lower-level tests.

## Build page objects and fixtures

- Reuse one `page-objects/*-page-object.ts` per screen and shared shell.
  Find controls only by accessible role, label or text, never by CSS, XPath
  or test IDs. Add missing names to controls.
  Expose goal methods and named `Locator` getters. Keep assertions outside.
- Call `resetApp(app, browser)` in `beforeEach` for clean data and cookies.
  Put authentication and unrelated prerequisites in domain helpers in
  `fixtures.ts`. Never seed
  the result or perform the tested action there.
- Replay each [external API](../../../docs/agents/testing.md#external-apis)
  that the workflow calls. Never let the app under test call a live provider.

## Write the scenarios and update the manifest

- In `scenarios/<workflow>.e2e.ts` use only fixtures and page object methods
  and locators with `expect`. Never import `server/`, `client/`, `common/`
  or `server/testing`, call `fetch()` or query raw elements.
- Wait for visible conditions. Verify destinations before disappearance.
  Never use `waitForTimeout`. Use no hardcoded dates without a fixed clock. Check password outcomes
  instead of values. Use `goOffline()` and `goOnline()` for recovery.
- Mark each feature workflow `covered` in `black-box-coverage.json` with its
  scenario paths. Close related beads issues.

## Verify

Run `pnpm run check`. Local browser checks are optional.

```sh
pnpm run test:e2e testing/e2e/scenarios/<workflow>.e2e.ts
pnpm run test:e2e:mutate testing/e2e/scenarios/<workflow>.e2e.ts --find '.toContainText(value)' --replace '.toContainText("wrong")'
```

For remote historical and mutation proof follow "Focused regression proof"
in `docs/agents/ci.md`. After authorized publication dispatch `e2e-proof.yml`.
Railway runs the full suite on schedule or manual dispatch.
