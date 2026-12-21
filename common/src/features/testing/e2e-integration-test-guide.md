# E2E Integration Test Guide

This guide documents the test style used in this repo for end-to-end integration tests inside `vitest`:

- use real database-backed storage/background layers
- only mock true external boundaries
- assert behavior before and after actions

## When to use this style

Use this style when you need to verify a full feature flow across layers (function/module -> storage -> DB rows, and optionally storage bucket objects).

Use unit tests instead when logic can be proven in isolation.

## Prerequisites

1. Start the local backend:

```bash
pnpm run db:start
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
    - backend tests: use `setupBackendTest`
    - extension tests: use `setupWebExtensionTest`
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
import { describe, it, expect, vi } from 'vitest'
import { setupBackendTest } from '../../testing/setup'
import { myFunction } from './my-function'

describe('myFunction integration', () => {
    it('persists expected data', async () => {
        const { callFunction, deps, testUser } = await setupBackendTest({
            setupTestUser: true,
        })
        if (!testUser) {
            throw new Error('Test user not found')
        }

        // Optional: mock external boundary only
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response('<html><body>Hello</body></html>', { status: 200 }),
        )

        // Optional precondition assertion
        const before = await deps.db
            .from('content_entities')
            .select('id')
            .eq('user_id', testUser.id)
        expect(before.error).toBeNull()
        expect(before.data ?? []).toHaveLength(0)

        const result = await callFunction(
            myFunction,
            { some: 'input' },
            { userId: testUser.id },
        )

        expect(result).toMatchObject({ ok: true })

        const after = await deps.db
            .from('content_entities')
            .select('id,type')
            .eq('user_id', testUser.id)
        expect(after.error).toBeNull()
        expect(after.data ?? []).toHaveLength(1)
    })
})
```

## Web extension integration pattern

Template:

```ts
import { describe, it, expect } from 'vitest'
import { setupWebExtensionTest } from '~/features/testing/setup'
import { TEST_USER } from '@app/common/features/testing/constants'

describe('feature integration', () => {
    it('runs full background/storage flow', async () => {
        const context = await setupWebExtensionTest({ setupTestUser: true })
        const { scripts } = context

        // Authenticate default test user
        try {
            await scripts.background.services.auth.authWithEmailAndPassword(
                TEST_USER.email,
                TEST_USER.password,
                'login',
            )
        } catch {
            await scripts.background.services.auth.authWithEmailAndPassword(
                TEST_USER.email,
                TEST_USER.password,
                'signup',
            )
        }

        const result =
            await scripts.background.modules.pageInteractions.someAction({
                input: 'value',
            })

        expect(result).toBeTruthy()
    })
})
```

## Data setup and cleanup

- `setupBackendTest` and `setupWebExtensionTest` call shared helpers from `@app/common/features/testing/database`.
- By default they run managed test cleanup (`clearTestDatabaseData`) unless `skipDataWipe: true` is set.
- The API URL check accepts `127.0.0.1` and `localhost`.
- `setupTestUser: true` bootstraps/authenticates a reusable test user.
- Managed cleanup deletes auth users with `user_metadata.memex_test_user === true`.
- Cleanup checks shared `content_entities` linked to deleted test users and scans shared social roots for rows without library references. It deletes shared rows that have no remaining library references.
- Use an email address reserved for tests. Test-user setup can mark an existing local account with that email for deletion during the next cleanup.
- Accounts named `test_*` are not disposable unless they carry the explicit test marker.
- Cleanup policy is forward-only (existing historical stale test accounts are not retroactively deleted by migration logic).

Use `skipDataWipe` only for multi-step scenarios where test ordering is intentional.

## External boundary mocking checklist

Mock these when needed:

- `globalThis.fetch` for third-party page fetches
- provider/service calls (OpenRouter, AssemblyAI, etc.)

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
pnpm run test:backend --run server/src/features/path/to/my-feature.test.ts
```

Extension single file:

```bash
pnpm run test:ext --run client/src/features/path/to/my-feature.test.ts
```

If tests rely on the local backend, keep `pnpm run db:start` running while executing them.
