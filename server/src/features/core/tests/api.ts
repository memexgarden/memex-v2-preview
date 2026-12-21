/**
 * Backend test fixture: `createTestBackend()`.
 *
 * Matches the boilerplate's API names where Memex's architecture allows
 * (`createTestBackend`, `backend.db`, `backend.close()`,
 * `createExternalHttpReplay`). Memex's backend is the launcher stack, so the
 * fixture does not build an app in process: it connects to an isolated
 * namespace stack (one per test run, see `.cache/e2e-round/HARNESS-BACKEND.md`)
 * and gives each test fresh accounts. It never wipes the database; `close()`
 * deletes only the accounts the test created, and their rows go with them.
 *
 * Usage:
 *   const backend = await createTestBackend()
 *   onTestFinished(() => backend.close())
 *   const alice = await backend.createUser()
 *   const result = await backend.callFunction('get-view', { as: alice, body })
 *   const { rows } = await backend.db.query('select ...', [alice.id])
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type pg from 'pg'
import { MEMEX_API_KEY_HEADER } from '@app/common/features/self-hosting/endpoints'
import type { BackendDatabase } from '~/types/database'
import {
    createDataClient,
    createDatabase,
    createRealtimeClient,
    createTestAccount,
    deleteTestAccount,
    newTestUserCredentials,
    requestJson,
    resolveTestStack,
    signInTestAccount,
    type HttpResult,
    type TestStack,
    type TestUserSession,
} from './index'

export {
    createExternalHttpReplay,
    type ExternalHttpCapture,
} from './external-http-replay'
export { createRealtimeClient, requestJson } from './index'
export type { HttpResult, TestStack } from './index'

export interface TestUser {
    id: string
    email: string
    password: string
    session: TestUserSession
    accessToken: string
    /** supabase-js on the public routes, signed in as this user (RLS applies). */
    client: SupabaseClient<BackendDatabase>
}

export interface CallFunctionOptions {
    /** Send the user's session as `Authorization: Bearer`. */
    as?: TestUser
    body?: unknown
    /** Raw request body; wins over `body`. */
    rawBody?: string
    method?: 'GET' | 'POST' | 'OPTIONS'
    /** Query string for GET requests. */
    query?: Record<string, string>
    /**
     * Extra headers. `null` removes a default header (`x-memex-key`,
     * `content-type`, `authorization`).
     */
    headers?: Record<string, string | null>
    /** Call the gateway origin (`MEMEX_API_URL`) instead of the public origin. */
    viaGateway?: boolean
}

export interface RealtimeSubscription {
    /** How the join ended: `SUBSCRIBED`, `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED`. */
    status: string
    error?: string
    messages: { event: string; payload: unknown }[]
    close(): Promise<void>
}

export interface QdrantPoint {
    id: string | number
    payload: Record<string, unknown>
}

export interface TestBackend {
    stack: TestStack
    /** Superuser Postgres pool for assertions, independent of Storage code. */
    db: pg.Pool
    /** supabase-js with the service-role key on the public routes. */
    serviceClient: SupabaseClient<BackendDatabase>
    /**
     * A new confirmed account, signed in. `initialize` (default true) runs
     * `initialize-user` as the app does after sign-up.
     */
    createUser(options?: { initialize?: boolean }): Promise<TestUser>
    /** A real HTTP call through the stack's functions runtime. */
    callFunction<Body = unknown>(
        name: string,
        options?: CallFunctionOptions,
    ): Promise<HttpResult<Body>>
    /** Joins a Realtime channel as the user and collects broadcasts. */
    subscribe(
        user: TestUser,
        topic: string,
        options?: { private?: boolean; event?: string; timeoutMs?: number },
    ): Promise<RealtimeSubscription>
    /** Points of the search collection that match a Qdrant filter. */
    qdrantPoints(filter: Record<string, unknown>): Promise<QdrantPoint[]>
    /** Polls `read` until it returns a truthy value. */
    waitFor<T>(
        read: () => Promise<T | null | undefined | false>,
        options: {
            description: string
            timeoutMs?: number
            intervalMs?: number
        },
    ): Promise<T>
    /** Deletes the accounts this backend created and closes connections. */
    close(): Promise<void>
}

export async function createTestBackend(): Promise<TestBackend> {
    const stack = await resolveTestStack()
    const db = createDatabase(stack)
    const serviceClient = createDataClient(stack, { key: stack.serviceRoleKey })
    const createdUsers: { id: string; user?: TestUser }[] = []
    const openSubscriptions = new Set<RealtimeSubscription>()

    const callFunction = async <Body = unknown>(
        name: string,
        options: CallFunctionOptions = {},
    ): Promise<HttpResult<Body>> => {
        const method = options.method ?? 'POST'
        const headers: Record<string, string> = {
            [MEMEX_API_KEY_HEADER]: stack.publishableKey,
            'content-type': 'application/json',
        }
        if (options.as) {
            headers.authorization = `Bearer ${options.as.accessToken}`
        }
        for (const [key, value] of Object.entries(options.headers ?? {})) {
            const existing = Object.keys(headers).find(
                (header) => header.toLowerCase() === key.toLowerCase(),
            )
            if (existing) delete headers[existing]
            if (value !== null) headers[key] = value
        }
        const base = options.viaGateway
            ? `${stack.apiUrl}/api/v1/functions`
            : stack.functionsUrl
        const url = new URL(`${base}/${name}`)
        for (const [key, value] of Object.entries(options.query ?? {})) {
            url.searchParams.set(key, value)
        }
        return requestJson<Body>(url.href, {
            method,
            headers,
            ...(method === 'POST'
                ? {
                      body:
                          options.rawBody ?? JSON.stringify(options.body ?? {}),
                  }
                : {}),
        })
    }

    const createUser = async (
        options: { initialize?: boolean } = {},
    ): Promise<TestUser> => {
        const credentials = newTestUserCredentials()
        const account = await createTestAccount(stack, credentials)
        const created: { id: string; user?: TestUser } = { id: account.id }
        createdUsers.push(created)
        const session = await signInTestAccount(stack, credentials)
        const user: TestUser = {
            id: account.id,
            email: account.email,
            password: credentials.password,
            session,
            accessToken: session.access_token,
            client: createDataClient(stack, {
                key: stack.publishableKey,
                accessToken: session.access_token,
            }),
        }
        created.user = user
        if (options.initialize ?? true) {
            const initialized = await callFunction('initialize-user', {
                as: user,
                body: { userId: user.id },
            })
            if (initialized.status !== 200) {
                throw new Error(
                    `initialize-user failed with status ${initialized.status}: ${JSON.stringify(initialized.body).slice(0, 300)}`,
                )
            }
        }
        return user
    }

    const subscribe = async (
        user: TestUser,
        topic: string,
        options: { private?: boolean; event?: string; timeoutMs?: number } = {},
    ): Promise<RealtimeSubscription> => {
        const client = createRealtimeClient(stack, user.accessToken)
        await client.setAuth(user.accessToken)
        const channel = client.channel(topic, {
            config: { private: options.private ?? true },
        })
        const messages: RealtimeSubscription['messages'] = []
        channel.on(
            'broadcast',
            { event: options.event ?? '*' },
            (message: { event: string; payload: unknown }) => {
                messages.push({
                    event: message.event,
                    payload: message.payload,
                })
            },
        )
        const result = await new Promise<{ status: string; error?: string }>(
            (resolve) => {
                const timer = setTimeout(
                    () => resolve({ status: 'TIMED_OUT' }),
                    options.timeoutMs ?? 15_000,
                )
                channel.subscribe((status, error) => {
                    if (
                        status === 'SUBSCRIBED' ||
                        status === 'CHANNEL_ERROR' ||
                        status === 'TIMED_OUT' ||
                        status === 'CLOSED'
                    ) {
                        clearTimeout(timer)
                        resolve({ status, error: error?.message })
                    }
                })
            },
        )
        const subscription: RealtimeSubscription = {
            ...result,
            messages,
            async close() {
                openSubscriptions.delete(subscription)
                await client.removeAllChannels()
                client.disconnect()
            },
        }
        openSubscriptions.add(subscription)
        return subscription
    }

    const qdrantPoints = async (
        filter: Record<string, unknown>,
    ): Promise<QdrantPoint[]> => {
        const points: QdrantPoint[] = []
        let offset: unknown = null
        do {
            const result = await requestJson<{
                result?: { points: QdrantPoint[]; next_page_offset: unknown }
                status?: unknown
            }>(
                `${stack.qdrantUrl}/collections/${stack.qdrantCollection}/points/scroll`,
                {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        ...(stack.qdrantApiKey
                            ? { 'api-key': stack.qdrantApiKey }
                            : {}),
                    },
                    body: JSON.stringify({
                        filter,
                        limit: 256,
                        with_payload: true,
                        with_vector: false,
                        ...(offset != null ? { offset } : {}),
                    }),
                },
            )
            if (result.status !== 200 || !result.body.result) {
                throw new Error(
                    `Qdrant scroll failed with status ${result.status}: ${JSON.stringify(result.body).slice(0, 300)}`,
                )
            }
            points.push(...result.body.result.points)
            offset = result.body.result.next_page_offset
        } while (offset != null)
        return points
    }

    const waitFor = async <T>(
        read: () => Promise<T | null | undefined | false>,
        options: {
            description: string
            timeoutMs?: number
            intervalMs?: number
        },
    ): Promise<T> => {
        const deadline = Date.now() + (options.timeoutMs ?? 60_000)
        for (;;) {
            const value = await read()
            if (value) return value
            if (Date.now() > deadline) {
                throw new Error(`Timed out waiting for ${options.description}.`)
            }
            await new Promise((resolve) =>
                setTimeout(resolve, options.intervalMs ?? 500),
            )
        }
    }

    /**
     * Views can only be deleted through the view lifecycle functions (a
     * trigger refuses the account's cascade), so the user deletes them first.
     */
    const deleteViewsOf = async (user: TestUser) => {
        const { rows } = await db.query<{ id: string }>(
            'select id from public.views where user_id = $1',
            [user.id],
        )
        for (const { id } of rows) {
            const result = await callFunction('delete-view', {
                as: user,
                body: { viewId: id },
            })
            if (result.status !== 200) {
                throw new Error(
                    `Cleanup of view ${id} failed with status ${result.status}: ${JSON.stringify(result.body).slice(0, 300)}`,
                )
            }
        }
    }

    const close = async () => {
        for (const subscription of Array.from(openSubscriptions)) {
            await subscription.close()
        }
        const failures: unknown[] = []
        for (const { id, user } of createdUsers.splice(0)) {
            try {
                const { rows } = await db.query(
                    'select 1 from memex_auth."user" where id = $1',
                    [id],
                )
                if (!rows.length) continue
                if (user) await deleteViewsOf(user)
                await deleteTestAccount(stack, id)
            } catch (error) {
                failures.push(error)
            }
        }
        await db.end()
        if (failures.length) {
            throw new AggregateError(failures, 'Test account cleanup failed.')
        }
    }

    return {
        stack,
        db,
        serviceClient,
        createUser,
        callFunction,
        subscribe,
        qdrantPoints,
        waitFor,
        close,
    }
}
