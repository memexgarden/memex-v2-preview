/**
 * Backend entry (process): a launcher stack started with a port offset is
 * healthy on the shifted ports (coverage-plan/backend-only.md, native
 * launcher: start-and-health). Reads the running test namespace only; it
 * never starts, stops or touches the developer stack or default ports.
 * Idle sleep and wake need their own short-idle namespace and are not
 * covered here.
 */
import { describe, expect, it } from 'vitest'
import { requestJson, resolveTestStack } from '../core/tests/index'

// Default ports of the launcher (server/launcher/config.mjs DEFAULT_PORTS).
const DEFAULT_GATEWAY_PORT = 54321
const DEFAULT_WORKERS_PORT = 8082

describe('launcher health', () => {
    it('the server, readiness checks, workers and auth answer on the offset ports', async () => {
        const stack = await resolveTestStack()

        expect(Number(new URL(stack.apiUrl).port)).toBe(
            DEFAULT_GATEWAY_PORT + stack.portOffset,
        )

        const health = await requestJson(`${stack.baseUrl}/healthz`)
        expect(health).toMatchObject({
            status: 200,
            body: { ok: true, service: 'memex-self-hosted-server' },
        })

        const ready = await requestJson<{
            ready: boolean
            checks: Record<string, boolean>
        }>(`${stack.baseUrl}/readyz`)
        expect(ready.status).toBe(200)
        expect(ready.body.ready).toBe(true)
        expect(
            Object.entries(ready.body.checks).filter(([, ok]) => !ok),
        ).toEqual([])
        expect(Object.keys(ready.body.checks)).toEqual(
            expect.arrayContaining([
                'auth',
                'storage',
                'migrations',
                'functionsAlwaysOn',
                'backgroundWorkers',
            ]),
        )

        const version = await requestJson<{ serverVersion?: string }>(
            `${stack.baseUrl}/version`,
        )
        expect(version.status).toBe(200)
        expect(version.body.serverVersion).toEqual(expect.any(String))

        const auth = await requestJson(`${stack.authApiUrl}/health`)
        expect(auth.status).toBe(200)

        const workers = await requestJson<{
            ok: boolean
            enabledRunnerNames: string[]
        }>(`http://127.0.0.1:${DEFAULT_WORKERS_PORT + stack.portOffset}/ping`)
        expect(workers.status).toBe(200)
        expect(workers.body.ok).toBe(true)
        expect(workers.body.enabledRunnerNames).toEqual(
            expect.arrayContaining([
                'content-indexing-resume',
                'content-body-cleanup',
                'pdf-ingestion',
            ]),
        )
    })
})
