/**
 * Regression: under CPU load, outgoing calls from the backend failed with
 * `fetch failed` → AggregateError [ETIMEDOUT, ENETUNREACH, ...]. Node gives
 * each address of a host only 250 ms (autoSelectFamilyAttemptTimeout); an
 * event-loop stall of ~400 ms during connect timed out every attempt although
 * the IPv4 address answered. Every backend Node entry point now raises the
 * attempt timeout at startup (server/launcher/network-defaults.mjs).
 *
 * Needs no backend stack: a local TCP server stands in for the remote host.
 */
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer, request, type Server } from 'node:http'
import {
    getDefaultAutoSelectFamilyAttemptTimeout,
    setDefaultAutoSelectFamilyAttemptTimeout,
    type AddressInfo,
    type LookupFunction,
} from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
    AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS,
    applyBackendNetworkDefaults,
} from '../../launcher/network-defaults.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const NODE_DEFAULT_ATTEMPT_TIMEOUT_MS = getDefaultAutoSelectFamilyAttemptTimeout()
// The stall group N measured while saving a page under load.
const EVENT_LOOP_STALL_MS = 400

function blockEventLoop(ms: number): void {
    const end = Date.now() + ms
    while (Date.now() < end) {
        // Busy wait: the event loop cannot run timers or I/O meanwhile.
    }
}

/**
 * Resolves the host to a reachable IPv4 address and an IPv6 address nothing
 * listens on (like a host without an IPv6 route), then stalls the event loop
 * right after Node starts the first connection attempt.
 */
function lookupWithStallDuringConnect(): LookupFunction {
    return (_hostname, _options, callback) => {
        setImmediate(() => {
            ;(callback as (error: null, addresses: object[]) => void)(null, [
                { address: '127.0.0.1', family: 4 },
                { address: '::1', family: 6 },
            ])
            blockEventLoop(EVENT_LOOP_STALL_MS)
        })
    }
}

async function getThroughStalledConnect(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
        const outgoing = request(
            {
                host: 'api.example.test',
                port,
                path: '/',
                agent: false,
                lookup: lookupWithStallDuringConnect(),
            },
            (response) => {
                response.resume()
                response.once('end', () => resolve(response.statusCode ?? 0))
            },
        )
        outgoing.once('error', reject)
        outgoing.end()
    })
}

describe('backend network defaults', () => {
    let server: Server
    let port: number

    beforeAll(async () => {
        server = createServer((_request, response) => {
            response.end('ok')
        })
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        port = (server.address() as AddressInfo).port
    })

    afterAll(async () => {
        server.close()
        await once(server, 'close')
    })

    afterEach(() => {
        setDefaultAutoSelectFamilyAttemptTimeout(
            NODE_DEFAULT_ATTEMPT_TIMEOUT_MS,
        )
    })

    it('a connect stalled by a busy event loop fails with the Node default', async () => {
        expect(NODE_DEFAULT_ATTEMPT_TIMEOUT_MS).toBe(250)

        const error = await getThroughStalledConnect(port).then(
            () => null,
            (caught: unknown) => caught,
        )

        expect(error).toBeInstanceOf(AggregateError)
        expect(
            (error as AggregateError).errors.map(
                (attempt: NodeJS.ErrnoException) => attempt.code,
            ),
        ).toContain('ETIMEDOUT')
    })

    it('the same stalled connect succeeds after applyBackendNetworkDefaults', async () => {
        applyBackendNetworkDefaults()
        expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(
            AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS,
        )

        await expect(getThroughStalledConnect(port)).resolves.toBe(200)
    })

    // Each process the launcher starts (hosted Railway services and
    // self-hosted alike) applies the defaults before it does anything else.
    // A preloaded probe reports the value the entry point sets and exits.
    const PROBE = `
        import net from 'node:net'
        import { syncBuiltinESMExports } from 'node:module'
        const set = net.setDefaultAutoSelectFamilyAttemptTimeout
        net.setDefaultAutoSelectFamilyAttemptTimeout = (value) => {
            set(value)
            process.stdout.write('attempt-timeout=' + value + '\\n')
            process.exit(0)
        }
        syncBuiltinESMExports()
    `
    const ENTRY_POINTS = [
        // core: auth, storage, functions and the self-hosted server in one process
        { file: 'server/launcher/core.mjs', tsconfig: 'server/tsconfig.json' },
        {
            file: 'server/src/runtime/background-workers/index.ts',
            tsconfig: 'server/tsconfig.json',
        },
        {
            file: 'server/services/railway/provider-runtime/src/server.ts',
            tsconfig: 'server/services/railway/provider-runtime/tsconfig.json',
        },
        {
            file: 'server/services/railway/functions/server.mjs',
            tsconfig: 'server/tsconfig.json',
        },
        {
            file: 'server/services/railway/auth/server.mjs',
            tsconfig: 'server/tsconfig.json',
        },
        {
            file: 'server/services/railway/storage-gateway/server.mjs',
            tsconfig: 'server/tsconfig.json',
        },
        {
            file: 'server/src/runtime/self-hosted/index.ts',
            tsconfig: 'server/tsconfig.json',
        },
        {
            file: 'server/src/runtime/user-data-migration/index.ts',
            tsconfig: 'server/tsconfig.json',
        },
    ]

    it.each(ENTRY_POINTS)(
        '$file applies the attempt timeout at startup',
        ({ file, tsconfig }) => {
            const result = spawnSync(
                process.execPath,
                [
                    '--import',
                    'tsx',
                    '--import',
                    `data:text/javascript,${encodeURIComponent(PROBE)}`,
                    path.join(REPO_ROOT, file),
                ],
                {
                    cwd: REPO_ROOT,
                    encoding: 'utf8',
                    timeout: 60_000,
                    env: {
                        PATH: process.env.PATH,
                        HOME: process.env.HOME,
                        TSX_TSCONFIG_PATH: path.join(REPO_ROOT, tsconfig),
                    },
                },
            )

            expect(result.stdout, result.stderr).toContain(
                `attempt-timeout=${AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS}`,
            )
            expect(result.status).toBe(0)
        },
        90_000,
    )
})
