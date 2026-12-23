# E2E Integration Test Guide

This guide documents the test style used in this repo for end-to-end integration tests inside `vitest`:

- use real database-backed storage/background layers
- only mock true external boundaries
- assert behavior before and after actions

## When to use this style

Use this style when you need to verify a full feature flow across layers (function/module -> storage -> DB rows, and optionally storage bucket objects).

Use unit tests instead when logic can be proven in isolation.

## Prerequisites

1. Start an isolated backend namespace:

```bash
pnpm run e2e:ns up backend --port-offset 200
```

2. Make sure workspace checks pass before/after adding tests:

```bash
pnpm run check:backend
pnpm run lint:backend
pnpm run check:ext
pnpm run lint:ext
pnpm run lint:common
```

## Core rules

1. Prefer real modules:
   - backend tests: use `createTestBackend()` from `server/src/features/core/tests/api.ts`
   - extension tests: see [Web extension tests](#web-extension-tests)
2. Mock only external boundaries (network APIs/providers), not core storage/background architecture.
3. Keep assertions structured:
   - assert preconditions/state
   - execute action
   - assert final state and persisted rows
4. Use deterministic IDs where relevant and assert identity behavior explicitly.
5. Keep each test focused on one behavior.

## Backend function integration pattern

Template:

```ts
import { describe, it, expect, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";

describe("my-function integration", () => {
  it("persists expected data", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();

    const before = await backend.db.query<{ id: string }>(
      "select id from public.content_entities where user_id = $1",
      [user.id],
    );
    expect(before.rows).toHaveLength(0);

    const result = await backend.callFunction<{ ok: boolean }>("my-function", {
      as: user,
      body: { some: "input" },
    });

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true });

    const after = await backend.db.query<{ id: string; type: string }>(
      "select id, type from public.content_entities where user_id = $1",
      [user.id],
    );
    expect(after.rows).toHaveLength(1);
  });
});
```

## Web extension tests

The client has no harness with a real backend. Use one of these:

- For Logic and Background modules, use the service setups with test doubles: `setupBackgroundTestServices` in `client/src/features/core/live/services/background/test-background-services.ts` and `setupContentScriptTestServices` in `client/src/features/core/live/services/content-script/test-content-script-services.ts`. They need no backend.
- For a full flow through the extension and the backend, write a scenario for `pnpm run test:e2e:extension`.

## Data setup and cleanup

- `createTestBackend()` connects to an isolated namespace stack selected by `MEMEX_TEST_NAMESPACE` (default `backend`) and refuses the developer stack and non-loopback targets.
- Each test creates fresh confirmed accounts with `backend.createUser()` instead of wiping the database.
- `backend.close()` deletes only the accounts that the test created and closes the database pool and Realtime subscriptions.

## External boundary mocking checklist

`backend.callFunction()` runs the handler in the server process of the namespace. A mock in the test process, such as `vi.spyOn(globalThis, "fetch")`, does not reach it, and the handler calls the real provider.

To fake a third-party page or a provider (OpenRouter, AssemblyAI, etc.), test the Service in the test process and give it a test `fetch`. Example: `server/src/features/auth/services/auth-service.test.ts`. `createExternalHttpReplay()` in `server/src/features/core/tests/external-http-replay.ts` makes such a `fetch` from recorded responses.

Do not mock:

- storage classes used by the feature under test
- background logic classes used by the feature under test
- Database table interactions used by the feature under test

## What to assert

At minimum, verify:

1. returned function/module response
2. expected persistent rows in relevant tables
3. expected references/tags/library links for entity-graph behavior
4. for image/file flows, object availability in storage path

For regressions, add assertions for previous bug conditions (for example wrong IDs, missing relations, duplicate rows).

## Running targeted tests

Backend single file:

```bash
cd server && MEMEX_TEST_NAMESPACE=backend pnpm exec vitest run src/features/path/to/my-feature.test.ts
```

Extension single file:

```bash
pnpm run test:ext --run client/src/features/path/to/my-feature.test.ts
```

Keep the isolated namespace running while executing backend integration tests (`pnpm run e2e:ns up backend --port-offset 200`).
