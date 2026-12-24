# Feature implementation

Read `docs/agents/code-architecture.md` and `docs/agents/testing.md`.
Follow the model feature that `docs/agents/README.md` names. Do the steps in
order. Use kebab-case under each `src/features/<feature>/` and camelCase
collection keys.

## Backend

1. For persistence, get schema approval first. Follow `database.md` and run
   `pnpm run db:migration:create create-<table>`. Leave `migrations.ts` to
   the command. Copy the standard columns and `updated_at` trigger.
   Map snake_case SQL to camelCase `BaseTable` in `storage/types.ts`.
   Append-only tables use `AppendOnlyTable` and `APPEND_ONLY_TABLES`
   without `updatedAt`. Extend `DatabaseSchema` in `core/database/database.ts`.
   `database-schema.test.ts` names a missing standard column or trigger.
2. Limit each query to records the user can read in `storage/<feature>-storage.ts`. Return
   Effects in `logic/<feature>-logic.ts`. Follow transaction rules for
   multiple writes. Use `validator()` and `runHandlerEffect` in
   `handlers/<feature>-handlers.ts`.
3. Do all three registrations: Storage and Logic in `core/types.ts`,
   `createStorage` and `logic` in `core/compose-app.ts`, and the route in
   `createBusinessHttpApp` in `core/server/http-app.ts` behind the session
   gate. Before a route without a session, read
   [route classes](../../../docs/agents/recipes/route-classes.md).
4. Give each write route one of three: `returnsChanges` with its entity kind
   in `core/server/api-changes.ts`, a `noCacheRoutes` entry with its reason
   in `lint.project.json` for writes that change no cached data, or
   `externalCaller` for routes that only other services call. The route
   contract test fails otherwise.
5. Run `pnpm --filter server... run build` for client API types.

## Client

1. Follow `ui-server-data.md`. Lint rejects API calls outside
   `ui/<feature>-global-plugin.ts`.
   Use `CachedLoad` with `runEffect` per data kind. Start with `null` and skip
   loads in `onInitialize()`. Register in `core/ui/global-plugins.ts`.
   Export the reader type from `types.ts`.
2. Pass `useGlobalReader("<feature>")` in UI Logic `deps`. Hold and ensure
   keys on the reader. Keep only forms, drafts and write-task state locally.
   A Logic may load its own data only if the data belongs to one short task,
   is too large to keep or changes faster than a cache can follow. Give the
   reason in a comment and in `lint.project.json` under `localLoads`.
3. Give each task and save a lazy Effect factory. Run row and card actions
   with `KeyedSavesPlugin`, not `executeTask`.
   Add the page, route and navigation to `core/ui/routes.tsx`.

## Composition and tests

Logic calls a Service for each external system, never the system itself.
Add its interface to the Service collection in the workspace's
`core/types.ts` and its live implementation to `core/live/index.ts`. Add
frontend Storage and Service classes to `client/src/features/core/types.ts`
and construct them in its `core/live/index.ts` and `core/tests/index.ts`. Test adapters with `createExternalHttpReplay` and
redacted real captures. Application tests may fake external providers.
Lint rejects classes in the wrong directory, Logic that imports another
feature and classes that no composition file constructs. Its message cites
the rule.

[Fast mode](fast-mode.md) postpones the tests, the coverage file entries and
`pnpm run check` below. The questions about workflows stay.
Choose tests by risk. Prefer `write-integration-test` with `setupLogicTest`
for UI behavior. Unit-test stateless helpers. No file pairing or coverage
quota applies. Ask the person to name the user-facing workflows and say if
each is stable. Use `write-black-box-test` for stable workflows. In
`testing/e2e/black-box-coverage.json`, mark tested workflows `covered`. For
changing or unconfirmed workflows, file a beads issue for later tests and
mark them `unstable` with its ID. Keep the file valid. Missing and `unstable`
entries give nonblocking CI warnings. Run focused regressions and
`pnpm run check`. Do not require a full local browser run. Pull request CI
runs browser builds and the live start check, and a schedule runs the full
black box suite.
