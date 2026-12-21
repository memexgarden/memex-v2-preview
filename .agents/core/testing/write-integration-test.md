# Write an integration test

Read `docs/agents/testing.md` and relevant fixtures. Identify the failure and
observable outcome. Keep a useful existing test instead of adding a layer.
No test file is required per class or method. Consult the model feature in
`docs/agents/README.md` only for comparable paths.

## Choose the entry and outcome

- For UI paths use `setupLogicTest` in `client/src/features/core/tests/full-application.ts`.
- Only without UI Logic use `createFullApplication` or `createTestBackend`
  from `server/testing` for middleware, schema, operators, workers,
  server-only pipelines or authorization requests the UI cannot make.
- Stateless checks belong in `*.unit.test.ts` under `unit` without app fixtures.

## Build the focused regression

Seed unrelated prerequisites through APIs or trusted fixtures. Never seed
the result. Keep handlers, Logic, parsing, Storage and events real. Test
provider adapters with `createExternalHttpReplay` and redacted real captures.
Application tests may use composition-root external fakes and deterministic
runtime controls.

Pass global readers in deps. Assert relevant records directly in the database,
independent of production Storage. Check relationships, events, projections,
refusal or recovery as needed. Add only failure cases the risk needs.
Assert intermediate state only when timing or optimism is part of the
defect. For in-flight states use
`transport.holdNextRequest()` or `holdNextResponse()`. Await `reached` before
inspection. Release before awaiting completion. Fixtures own cleanup.
Direct backend callers close via `onTestFinished`.

## Establish proof

For fixes show the relevant assertion failing before and passing after.
Separately verify sensitivity with a bounded wrong expectation. Missing
captures and failed startup or setup do not prove the bug. Report blocked
reproduction instead of success. Run the affected file, not the whole suite.
The root command builds backend and common first.

```sh
pnpm run test:feature src/features/<feature>/<file>.test.ts
```

Follow agreed timing for shared verification. CI handles recurring
`test:e2e:proof`. Report risk, entry, commands, results and gaps. Justify
exclusions by risk and existing coverage.
