/**
 * The project's side of the backend test fixture (see `api.ts`).
 *
 * Memex's backend is the native-launcher stack (Postgres, PostgREST, Realtime,
 * Qdrant, object storage, core with auth/storage/functions, gateway, workers),
 * not an in-process app. A test therefore talks to an isolated launcher stack
 * (a "namespace" under `.cache/e2e/<namespace>`) over the same HTTP routes the
 * web app, the extension and the SDK use, and reads Postgres and Qdrant
 * directly for its assertions.
 *
 * The namespace's URLs and keys come from the launcher's own config loader,
 * so this file never derives ports itself.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { RealtimeClient, type RealtimeChannel } from '@supabase/realtime-js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import {
    MEMEX_API_KEY_HEADER,
    MEMEX_API_KEY_QUERY_PARAM,
    MEMEX_PUBLIC_ENDPOINT_PATHS,
} from '@app/common/features/self-hosting/endpoints'
import { withMemexApiRequests } from '@app/common/features/self-hosting/api-client-fetch'
import type { BackendDatabase } from '~/types/database'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../..',
)
const developerHome = path.join(repoRoot, '.cache/native-backend')
/** The developer's stack uses offset 0 and some processes on +100. */
const MIN_TEST_PORT_OFFSET = 200

export const DEFAULT_TEST_NAMESPACE = 'backend'

/** URLs and credentials of one isolated launcher stack. */
export interface TestStack {
    runtimeClient(service: RuntimeService): SupabaseClient<BackendDatabase>
    namespace: string
    homeDir: string
    portOffset: number
    /** The public origin clients use (web app, extension, SDK). */
    baseUrl: string
    /** The gateway origin (`MEMEX_API_URL`), what server code calls. */
    apiUrl: string
    functionsUrl: string
    authApiUrl: string
    restUrl: string
    realtimeUrl: string
    qdrantUrl: string
    qdrantApiKey: string
    qdrantCollection: string
    /** Superuser connection for assertions. Never handed to app code. */
    databaseUrl: string
    serviceRoleKey: string
    publishableKey: string
    backgroundWorkerToken: string
}

type RuntimeService = 'core' | 'workers' | 'provider-runtime'

interface LauncherConfig {
    access: Record<RuntimeService, { MEMEX_SERVICE_ROLE_KEY: string }>
    homeDir: string
    portOffset: number
    publicOrigin: string
    apiOrigin: string
    qdrantUrl: string
    superuserDatabaseUrl: string
    backgroundWorkerServiceToken?: string
    env: Record<string, string | undefined>
    credentials: {
        serviceKey: string
        publishableKey?: string
        anonKey?: string
        qdrantApiKey?: string
        backgroundWorkerServiceToken?: string
    }
}

function isLoopback(url: string): boolean {
    const host = new URL(url).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

let cachedStack: Promise<TestStack> | undefined

/**
 * Reads the namespace named by `MEMEX_TEST_NAMESPACE` (default `backend`).
 * Refuses the developer's stack and anything that is not on loopback.
 */
export function resolveTestStack(): Promise<TestStack> {
    cachedStack ??= loadTestStack(
        process.env.MEMEX_TEST_NAMESPACE?.trim() || DEFAULT_TEST_NAMESPACE,
    ).catch((error) => {
        cachedStack = undefined
        throw error
    })
    return cachedStack
}

async function loadTestStack(namespace: string): Promise<TestStack> {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(namespace)) {
        throw new Error(`Invalid test namespace "${namespace}".`)
    }
    const homeDir = path.join(repoRoot, '.cache/e2e', namespace)
    if (path.resolve(homeDir) === path.resolve(developerHome)) {
        throw new Error('Backend tests never use the developer stack.')
    }
    if (!existsSync(path.join(homeDir, '.env'))) {
        throw new Error(
            `Test namespace "${namespace}" does not exist. Start it with: node testing/e2e/scripts/backend-namespace.mjs up ${namespace} --port-offset <N>`,
        )
    }
    const launcherConfigPath = path.join(repoRoot, 'server/launcher/config.mjs')
    const { loadLauncherConfig } = (await import(
        /* @vite-ignore */ launcherConfigPath
    )) as {
        loadLauncherConfig: (options: {
            mode: 'local'
            homeDir: string
        }) => Promise<LauncherConfig>
    }
    // The launcher lets process.env override the namespace's .env. The test
    // process carries Vitest's env, so the config loads with a bare env.
    const previousEnv = process.env
    process.env = {
        PATH: previousEnv.PATH,
        HOME: previousEnv.HOME,
    }
    let config: LauncherConfig
    try {
        config = await loadLauncherConfig({ mode: 'local', homeDir })
    } finally {
        process.env = previousEnv
    }
    if (config.portOffset < MIN_TEST_PORT_OFFSET) {
        throw new Error(
            `Test namespace "${namespace}" uses port offset ${config.portOffset}; test stacks use ${MIN_TEST_PORT_OFFSET} or more.`,
        )
    }
    for (const url of [
        config.publicOrigin,
        config.apiOrigin,
        config.qdrantUrl,
        config.superuserDatabaseUrl,
    ]) {
        if (!isLoopback(url)) {
            throw new Error('Backend tests only run against loopback stacks.')
        }
    }
    const baseUrl = new URL(config.publicOrigin).origin
    const realtimeUrl = new URL(MEMEX_PUBLIC_ENDPOINT_PATHS.realtime, baseUrl)
    realtimeUrl.protocol = realtimeUrl.protocol.replace('http', 'ws')
    const publishableKey =
        config.credentials.publishableKey || config.credentials.anonKey || ''
    const backgroundWorkerToken =
        config.credentials.backgroundWorkerServiceToken ||
        config.backgroundWorkerServiceToken ||
        ''
    if (!config.credentials.serviceKey || !publishableKey) {
        throw new Error(`Test namespace "${namespace}" has no API keys.`)
    }
    const stack: TestStack = {
        runtimeClient: (service) =>
            createDataClient(stack, {
                key: config.access[service].MEMEX_SERVICE_ROLE_KEY,
            }),
        namespace,
        homeDir,
        portOffset: config.portOffset,
        baseUrl,
        apiUrl: new URL(config.apiOrigin).origin,
        functionsUrl: baseUrl + MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
        authApiUrl: baseUrl + MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
        restUrl: baseUrl + MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
        realtimeUrl: realtimeUrl.href,
        qdrantUrl: config.qdrantUrl,
        qdrantApiKey: config.credentials.qdrantApiKey ?? '',
        qdrantCollection: config.env.QDRANT_COLLECTION || 'memex_search_v1',
        databaseUrl: config.superuserDatabaseUrl,
        serviceRoleKey: config.credentials.serviceKey,
        publishableKey,
        backgroundWorkerToken,
    }
    await assertStackIsUp(stack)
    return stack
}

async function assertStackIsUp(stack: TestStack): Promise<void> {
    try {
        const response = await fetch(`${stack.authApiUrl}/health`, {
            signal: AbortSignal.timeout(5_000),
        })
        await response.body?.cancel()
        if (response.ok) return
    } catch {
        // Reported below.
    }
    throw new Error(
        `Test namespace "${stack.namespace}" is not running at ${stack.baseUrl}. Start it with: node testing/e2e/scripts/backend-namespace.mjs up ${stack.namespace}`,
    )
}

/** A superuser pool for assertions, independent of Storage code. */
export function createDatabase(stack: TestStack): Pool {
    return new Pool({ connectionString: stack.databaseUrl, max: 4 })
}

/**
 * A supabase-js data client on the stack's public routes, as the app builds
 * it (`withMemexApiRequests`). With `accessToken`, it acts as that user.
 */
export function createDataClient(
    stack: TestStack,
    options: { key: string; accessToken?: string },
): SupabaseClient<BackendDatabase> {
    return createClient<BackendDatabase>(stack.baseUrl, options.key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
            fetch: withMemexApiRequests(fetch, [stack.baseUrl]),
            ...(options.accessToken
                ? {
                      headers: {
                          Authorization: `Bearer ${options.accessToken}`,
                      },
                  }
                : {}),
        },
    })
}

export interface TestUserSession {
    access_token: string
    refresh_token: string
    expires_at: number
    user: { id: string; email?: string }
}

export interface TestUserCredentials {
    email: string
    password: string
}

/** A deliverable domain that Memex owns; the address never receives mail. */
export function newTestUserCredentials(): TestUserCredentials {
    return {
        email: `backend-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}@testing.memex.garden`,
        password: `Be-${randomBytes(12).toString('base64url')}`,
    }
}

export interface HttpResult<Body = unknown> {
    status: number
    headers: Headers
    body: Body
}

export async function requestJson<Body = unknown>(
    url: string,
    init: RequestInit = {},
): Promise<HttpResult<Body>> {
    const response = await fetch(url, {
        redirect: 'manual',
        ...init,
        signal: init.signal ?? AbortSignal.timeout(120_000),
    })
    const text = await response.text()
    let body: unknown = text
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        // Not JSON; keep the text.
    }
    return {
        status: response.status,
        headers: response.headers,
        body: body as Body,
    }
}

function serviceHeaders(stack: TestStack): Record<string, string> {
    return {
        [MEMEX_API_KEY_HEADER]: stack.serviceRoleKey,
        authorization: `Bearer ${stack.serviceRoleKey}`,
        'content-type': 'application/json',
    }
}

/**
 * Creates a confirmed account through Memex Auth's admin route, the trusted
 * path the hosted operator tools and the E2E fixtures use.
 */
export async function createTestAccount(
    stack: TestStack,
    credentials: TestUserCredentials,
): Promise<{ id: string; email: string }> {
    const created = await requestJson<{ id?: string; email?: string }>(
        `${stack.authApiUrl}/admin/users`,
        {
            method: 'POST',
            headers: serviceHeaders(stack),
            body: JSON.stringify({
                email: credentials.email,
                password: credentials.password,
                email_confirm: true,
                app_metadata: { backend_test_managed: true },
                user_metadata: { backend_test_managed: true },
            }),
        },
    )
    if (created.status !== 200 || typeof created.body.id !== 'string') {
        throw new Error(
            `Test account creation failed with status ${created.status}: ${JSON.stringify(created.body).slice(0, 300)}`,
        )
    }
    return { id: created.body.id, email: credentials.email }
}

export async function signInTestAccount(
    stack: TestStack,
    credentials: TestUserCredentials,
): Promise<TestUserSession> {
    const result = await requestJson<TestUserSession>(
        `${stack.authApiUrl}/token?grant_type=password`,
        {
            method: 'POST',
            headers: {
                [MEMEX_API_KEY_HEADER]: stack.publishableKey,
                'content-type': 'application/json',
            },
            body: JSON.stringify(credentials),
        },
    )
    if (
        result.status !== 200 ||
        typeof result.body?.access_token !== 'string'
    ) {
        throw new Error(
            `Test account sign-in failed with status ${result.status}.`,
        )
    }
    return result.body
}

/**
 * Deletes the account through the admin route. The auth user's foreign keys
 * cascade to the account's own rows; nothing else in the stack is touched.
 */
export async function deleteTestAccount(
    stack: TestStack,
    userId: string,
): Promise<void> {
    const result = await requestJson(
        `${stack.authApiUrl}/admin/users/${userId}`,
        {
            method: 'DELETE',
            headers: serviceHeaders(stack),
        },
    )
    if (result.status !== 200 && result.status !== 404) {
        throw new Error(
            `Test account deletion failed with status ${result.status}.`,
        )
    }
}

/** A Realtime client authenticated as a user, wired as the app wires it. */
export function createRealtimeClient(
    stack: TestStack,
    accessToken: string,
): RealtimeClient {
    const client = new RealtimeClient(stack.realtimeUrl, {
        accessToken: async () => accessToken,
        params: { apikey: stack.publishableKey },
    })
    // realtime-js requires params.apikey; Memex reads the key from `key`.
    const params: Record<string, string> = {
        ...client.params,
        [MEMEX_API_KEY_QUERY_PARAM]: stack.publishableKey,
    }
    delete params.apikey
    client.params = params
    return client
}

export type { RealtimeChannel }
