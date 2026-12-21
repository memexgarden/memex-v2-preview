import { App, setExperimental } from '@supabase/lite'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { loadSelfHostedServerConfig } from '../../../server/src/features/self-hosting/config.ts'
import { createSelfHostedFunctionRuntime } from '../../../server/src/features/self-hosting/function-runtime.ts'
import { createSelfHostedStaticWebRuntime } from '../../../server/src/features/self-hosting/static-web.ts'
import {
    toWebRequest,
    writeWebResponse,
} from '../../../server/src/functions/utils/node-http.ts'
import { createDatabaseTemplate, openTestDatabase } from './database.ts'
import { createTestObjectStorage } from './object-storage.ts'
import { testPublishableKey as publishableKey } from './project.ts'

const port = Number(process.argv[2])
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('Pass the test app port allocated by the E2E runner.')
}

const origin = `http://127.0.0.1:${port}`
const secretKey = `sb_secret_${randomUUID().replaceAll('-', '')}`
const jwtSecret = randomUUID() + randomUUID()
for (const name of [
    'MEMEX_PUBLIC_API_URL',
    'MEMEX_INTERNAL_URL',
    'MEMEX_INTERNAL_AUTH_URL',
    'MEMEX_INTERNAL_REST_URL',
    'MEMEX_FUNCTIONS_URL',
    'DATABASE_URL',
    'DIRECT_DATABASE_URL',
    'MEMEX_DIRECT_DATABASE_URL',
])
    delete process.env[name]
Object.assign(process.env, {
    MEMEX_API_URL: origin,
    MEMEX_PUBLIC_ORIGIN: origin,
    MEMEX_ANON_KEY: publishableKey,
    MEMEX_SERVICE_ROLE_KEY: secretKey,
    MEMEX_FUNCTIONS_TEST_MODE: 'true',
    MEMEX_SOCIAL_PROVIDER_MODE: 'disabled',
})
const dataRoute = /^\/api\/v1\/(auth|rest|storage)(?=\/|$)/
const functionApp = new AsyncLocalStorage<
    Awaited<ReturnType<typeof createApplication>>
>()
globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.origin !== origin) {
        return Promise.reject(new Error(`External E2E request: ${url.origin}`))
    }
    const active = functionApp.getStore()
    if (!active || !dataRoute.test(url.pathname)) {
        return Promise.reject(
            new Error(`Unsupported server E2E request: ${url.pathname}`),
        )
    }
    return dispatchDataRequest(new Request(input, init), active)
}

const config = loadSelfHostedServerConfig({
    PORT: String(port),
    MEMEX_INSTANCE_ID: randomUUID(),
    MEMEX_PUBLIC_ORIGIN: origin,
    MEMEX_SERVER_VERSION: '0.0.0',
    MEMEX_MIN_EXTENSION_VERSION: '0.0.0',
    MEMEX_PUBLISHABLE_KEY: publishableKey,
    MEMEX_SOCIAL_PROVIDER_MODE: 'disabled',
    MEMEX_WEB_ROOT: fileURLToPath(
        new URL('../../../dist/client/web-self-hosted', import.meta.url),
    ),
    MEMEX_API_URL: origin,
    MEMEX_SERVICE_ROLE_KEY: secretKey,
    PROVIDER_RUNTIME_URL: origin,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: origin,
    MEMEX_MODEL_ORIGIN: origin,
})
const staticWeb = createSelfHostedStaticWebRuntime(config)
const logger = new ConsoleLoggerService({ minLevel: 'info' })
const functions = createSelfHostedFunctionRuntime({ config, logger })
setExperimental('storage', true)
const snapshot = await createDatabaseTemplate()

async function createApplication() {
    const connection = await openTestDatabase(snapshot)
    try {
        const app = new App({
            connection,
            auth: {
                enabled: true,
                jwt_secret: jwtSecret,
                publishable_key: publishableKey,
                secret_key: secretKey,
                site_url: origin,
                email: { enable_confirmations: false },
            },
            storage: { enabled: true },
            options: { server: { disableFallback: true } },
        })
        app._storageAdapter = createTestObjectStorage()
        await app.init()
        return { app, connection }
    } catch (error) {
        await connection.close()
        throw error
    }
}

async function readAuthAdminUser(
    request: Request,
    connection: Awaited<ReturnType<typeof openTestDatabase>>,
    userId: string,
): Promise<Response> {
    if (
        request.headers.get('x-memex-key') !== secretKey ||
        request.headers.get('authorization') !== `Bearer ${secretKey}`
    ) {
        return Response.json(
            { message: 'Service authentication required' },
            { status: 401 },
        )
    }
    const result = await connection.driver.query(
        `select id, aud, role, email, email_confirmed_at, phone, is_anonymous,
                raw_app_meta_data as app_metadata, raw_user_meta_data as user_metadata,
                created_at, updated_at, last_sign_in_at
         from auth.users where id = $1 and deleted_at is null`,
        [userId],
    )
    const user = result.rows[0]
    return user
        ? Response.json(user)
        : Response.json({ message: 'User not found' }, { status: 404 })
}

async function dispatchDataRequest(
    request: Request,
    { app, connection }: Awaited<ReturnType<typeof createApplication>>,
) {
    const userId = /^\/api\/v1\/auth\/admin\/users\/([0-9a-f-]{36})$/i.exec(
        new URL(request.url).pathname,
    )?.[1]
    return request.method === 'GET' && userId
        ? readAuthAdminUser(request, connection, userId)
        : app.fetch(await toLiteRequest(request))
}

// Lite serves each data API at /<service>/v1 and reads the key from `apikey`.
async function toLiteRequest(request: Request): Promise<Request> {
    const url = new URL(request.url)
    url.pathname = url.pathname.replace(dataRoute, '/$1/v1')
    const headers = new Headers(request.headers)
    const key = headers.get('x-memex-key')
    if (key !== null) {
        headers.delete('x-memex-key')
        headers.set('apikey', key)
    }
    return new Request(url, {
        method: request.method,
        headers,
        body: request.body ? await request.arrayBuffer() : undefined,
        signal: request.signal,
    })
}

let application = await createApplication()
let resetQueue = Promise.resolve()
const activeRequests = new Set<Promise<unknown>>()

async function withApplication<Result>(
    handle: (active: typeof application) => Promise<Result>,
): Promise<Result> {
    for (;;) {
        const pendingReset = resetQueue
        await pendingReset
        if (pendingReset !== resetQueue) continue
        const request = handle(application)
        activeRequests.add(request)
        try {
            return await request
        } finally {
            activeRequests.delete(request)
        }
    }
}

const server = createServer((request, response) => {
    void (async () => {
        const url = new URL(request.url ?? '/', origin)
        if (request.method === 'POST' && url.pathname === '/__e2e/reset') {
            const reset = resetQueue.then(async () => {
                await Promise.allSettled(activeRequests)
                const next = await createApplication()
                const previous = application
                application = next
                await previous.connection.close()
            })
            resetQueue = reset.catch(() => {})
            await reset
            response.writeHead(204).end()
            return
        }

        if (
            request.method === 'GET' &&
            url.pathname === '/__e2e/account-state'
        ) {
            const userId = url.searchParams.get('userId')
            if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) {
                response.writeHead(400).end()
                return
            }
            const result = await withApplication(({ connection }) =>
                connection.driver.query<{
                    sessions: number
                    email: string | null
                }>(
                    `select
                        (select count(*)::integer from auth.sessions where user_id = $1) as sessions,
                        (select email from public.user_profiles where id = $1) as email`,
                    [userId],
                ),
            )
            response.setHeader('content-type', 'application/json')
            response.end(JSON.stringify(result.rows[0]))
            return
        }

        if (dataRoute.test(url.pathname)) {
            const webRequest = await toWebRequest({
                request,
                url,
                maxBodyBytes: config.maxRequestBodyBytes,
            })
            await withApplication(async (active) => {
                const result = await dispatchDataRequest(webRequest, active)
                await writeWebResponse({
                    requestMethod: webRequest.method,
                    source: result,
                    target: response,
                })
            })
            return
        }

        if (url.pathname.startsWith('/api/v1/functions/')) {
            await withApplication((active) =>
                functionApp.run(active, () =>
                    functions.dispatch({ request, response, url }),
                ),
            )
            return
        }

        if (await staticWeb.serve({ request, response, url })) return
        response.writeHead(404).end('No matching endpoint in the E2E app.')
    })().catch((error: unknown) => {
        console.error(error)
        if (response.headersSent) {
            response.destroy()
        } else {
            response.writeHead(500).end('E2E app request failed.')
        }
    })
})

server.once('error', () => {
    process.exitCode = 1
    void application.connection.close()
})
server.listen(port, '127.0.0.1')

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        server.close(() => {
            void resetQueue.then(() => application.connection.close())
        })
        server.closeAllConnections()
    })
}
