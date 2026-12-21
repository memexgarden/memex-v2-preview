/**
 * Backend entry (process, real clock): the launcher's idle sleep
 * (coverage-plan/backend-only.md, native launcher: idle-sleep-and-wake).
 *
 * Needs a namespace started with `MEMEX_IDLE_SLEEP_MINUTES=1` and
 * `MEMEX_REALTIME_IDLE_SLEEP_MINUTES=1` in its .env (above the e2e-ns
 * overrides block), for example the `fresh` namespace:
 *   MEMEX_TEST_NAMESPACE=fresh pnpm exec vitest run src/features/self-hosting/launcher-idle-sleep.test.ts
 * Slow: each sleep takes about a minute of idle time.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    requestJson,
    type TestBackend,
} from '../core/tests/api'

const execFileAsync = promisify(execFile)
const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..',
)
const SLEEPING_SERVICES = ['qdrant', 'workers', 'provider-runtime', 'realtime']

interface NamespaceInfo {
    cacheDir: string
    ports: Record<string, number>
}

async function namespaceInfo(backend: TestBackend): Promise<NamespaceInfo> {
    return JSON.parse(
        await readFile(
            path.join(backend.stack.homeDir, 'namespace.json'),
            'utf8',
        ),
    ) as NamespaceInfo
}

async function serviceStates(
    backend: TestBackend,
    info: NamespaceInfo,
): Promise<Record<string, string>> {
    const { stdout } = await execFileAsync(
        process.execPath,
        [
            path.join(repoRoot, 'server/launcher/cli.mjs'),
            'status',
            '--json',
            '--home',
            backend.stack.homeDir,
            '--cache-dir',
            info.cacheDir,
        ],
        { cwd: repoRoot, timeout: 30_000 },
    )
    const rows = JSON.parse(stdout) as { name: string; state: string }[]
    return Object.fromEntries(rows.map((row) => [row.name, row.state]))
}

async function waitForStates(
    backend: TestBackend,
    info: NamespaceInfo,
    services: string[],
    state: string,
    timeoutMs: number,
) {
    return backend.waitFor(
        async () => {
            const states = await serviceStates(backend, info)
            return services.every((name) => states[name] === state)
                ? states
                : null
        },
        {
            description: `${services.join(', ')} to be ${state}`,
            timeoutMs,
            intervalMs: 5_000,
        },
    )
}

async function assertIdleSleepArmed(backend: TestBackend) {
    const spec = JSON.parse(
        await readFile(
            path.join(backend.stack.homeDir, 'state/pids/activator.spec.json'),
            'utf8',
        ),
    ) as { services?: { name: string; idleSleepMinutes?: number }[] }
    expect(
        Object.fromEntries(
            (spec.services ?? []).map((service) => [
                service.name,
                service.idleSleepMinutes,
            ]),
        ),
    ).toEqual({
        qdrant: 1,
        workers: 1,
        'provider-runtime': 1,
        realtime: 1,
        rest: 1,
        'object-storage': 1,
    })
}

describe('launcher idle sleep', () => {
    it('sleeping services answer their first request, then sleep again after a minute idle', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        await assertIdleSleepArmed(backend)
        const info = await namespaceInfo(backend)
        const user = await backend.createUser()

        await waitForStates(
            backend,
            info,
            SLEEPING_SERVICES,
            'sleeping',
            240_000,
        )

        const collections = await requestJson<{ status?: string }>(
            `${backend.stack.qdrantUrl}/collections`,
            {
                headers: backend.stack.qdrantApiKey
                    ? { 'api-key': backend.stack.qdrantApiKey }
                    : {},
            },
        )
        expect(collections.status).toBe(200)
        expect(collections.body.status).toBe('ok')

        // The workers runtime answers 503 "starting" until its runners run
        // (background-workers/runtime.ts); callers retry. Ready in ~1.2 s here.
        const workersUrl = `http://127.0.0.1:${info.ports.workers}/ping`
        const firstPing = await requestJson<{ ok?: boolean; error?: string }>(
            workersUrl,
        )
        expect([
            { status: 200, body: { ok: true } },
            { status: 503, body: { error: 'Background workers are starting' } },
        ]).toContainEqual({
            status: firstPing.status,
            body:
                firstPing.status === 200
                    ? { ok: firstPing.body.ok }
                    : { error: firstPing.body.error },
        })
        await backend.waitFor(
            async () => (await requestJson(workersUrl)).status === 200,
            {
                description: 'woken workers to answer /ping',
                timeoutMs: 10_000,
                intervalMs: 200,
            },
        )

        const providerRuntime = await requestJson(
            `http://127.0.0.1:${info.ports.providerRuntime}/health`,
        )
        expect(providerRuntime.status).toBe(200)

        // The join wakes Realtime. realtime-js gives a join 10 s; a wake can
        // take longer on a busy machine (30.8 s in a loaded run), so a join
        // that timed out is tried again, as the app's content-change feed does
        // (content-changes-realtime.ts). A refusal still fails at once.
        const subscription = await backend.waitFor(
            async () => {
                const attempt = await backend.subscribe(
                    user,
                    `user-content-changes:${user.id}`,
                )
                if (attempt.status === 'TIMED_OUT') {
                    await attempt.close()
                    return null
                }
                return attempt
            },
            {
                description: 'the woken Realtime to accept the join',
                timeoutMs: 120_000,
            },
        )
        expect(subscription.status).toBe('SUBSCRIBED')
        await subscription.close()

        const awake = await serviceStates(backend, info)
        expect(
            Object.fromEntries(
                SLEEPING_SERVICES.map((name) => [name, awake[name]]),
            ),
        ).toEqual({
            qdrant: 'running',
            workers: 'running',
            'provider-runtime': 'running',
            realtime: 'running',
        })

        await waitForStates(
            backend,
            info,
            SLEEPING_SERVICES,
            'sleeping',
            240_000,
        )
    }, 600_000)

    it('a pdf_ingestion_pending notification wakes the sleeping workers', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        await assertIdleSleepArmed(backend)
        const info = await namespaceInfo(backend)
        await waitForStates(backend, info, ['workers'], 'sleeping', 240_000)

        await backend.db.query("select pg_notify('pdf_ingestion_pending', '')")
        await waitForStates(backend, info, ['workers'], 'running', 30_000)
    }, 300_000)
})
