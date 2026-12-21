import {
    assertLocalTestTarget,
    clearTestDatabaseData,
    setupDatabaseTestUser,
    type MemexTestOptions,
} from '@app/common/features/testing/database'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setupDatabaseDeps } from '~/functions/utils/setup-deps'
import { invokeDirectFunction } from '~/functions/direct-invoke'
import { createTestBackendServices } from '~/services/test'
import type { TestBackendServiceOverrides } from '~/services/test'
import type { EdgeHandler, WrapperDeps } from '~/types'
import type { User } from '@supabase/supabase-js'
import {
    createMockRequest,
    createMockResponse,
    MockResponse,
    type MockRequest,
} from './mocks'
import {
    registerTestBackgroundTaskTracker,
    TestBackgroundTaskTracker,
} from './background-task-tracker'
import { testXSyncConfig } from './workflows'

export interface BackendTestOptions extends MemexTestOptions {
    testServiceOverrides?: TestBackendServiceOverrides
}

export interface BackendTestContext {
    deps: ReturnType<typeof setupDatabaseDeps>
    testUser?: User | null
    backgroundTasks: TestBackgroundTaskTracker
    callFunction: <Input, Output>(
        fn: EdgeHandler<Input, Output>,
        input: Input,
        options?: { userId?: string | null },
    ) => Promise<Output>
    invokeRegisteredFunction: (
        name: string,
        input: Record<string, unknown>,
        options?: { userId?: string | null },
    ) => Promise<unknown>
    callOnRequestFunction: <Input, Output>(
        fn: EdgeHandler<Input, Output>,
        req: MockRequest,
        options?: { userId?: string | null },
    ) => Promise<{
        status: number
        body: unknown
        headers: Record<string, string>
    }>
}

function createDefaultBackendTestEmail(): string {
    return `test_backend_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 10)}@example.com`
}

async function upsertTestUserProfileWithRetry(params: {
    deps: ReturnType<typeof setupDatabaseDeps>
    testUser: User
    retries?: number
}): Promise<void> {
    const retries = params.retries ?? 50

    for (let attempt = 0; attempt < retries; attempt++) {
        const now = Date.now()
        const nowIso = new Date(now).toISOString()
        const { error: userProfileError } = await params.deps.db
            .from('user_profiles')
            .upsert({
                id: params.testUser.id,
                email:
                    params.testUser.email ??
                    `test_${params.testUser.id}@example.com`,
                picture:
                    typeof params.testUser.user_metadata?.avatar_url ===
                    'string'
                        ? params.testUser.user_metadata.avatar_url
                        : null,
                settings: {},
                entitlements: {
                    createdAt: now,
                    updatedAt: now,
                    status: 'active',
                    usageBalancePaygMicros: 1_200_000,
                    usageBalanceSubscriptionMicros: 0,
                },
                created_at: nowIso,
                updated_at: nowIso,
            })

        if (!userProfileError) {
            const { error: publicProfileError } = await params.deps.db
                .from('user_public_profiles')
                .upsert(
                    {
                        user_id: params.testUser.id,
                        display_name:
                            typeof params.testUser.user_metadata?.name ===
                            'string'
                                ? params.testUser.user_metadata.name
                                : null,
                        metadata: {},
                        created_at: nowIso,
                        updated_at: nowIso,
                    },
                    { onConflict: 'user_id' },
                )
            if (publicProfileError) {
                throw publicProfileError
            }
            return
        }

        const message = userProfileError.message ?? ''
        const isProvisioningDelay = message.includes('user_profiles_id_fkey')
        if (!isProvisioningDelay || attempt === retries - 1) {
            throw userProfileError
        }

        await new Promise((resolve) => setTimeout(resolve, 200))
    }
}

function isUserProfileProvisioningDelayError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    return String((error as { message?: unknown }).message ?? '').includes(
        'user_profiles_id_fkey',
    )
}

function isRetryableAuthSetupError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorRecord = error as {
        name?: unknown
        status?: unknown
        message?: unknown
    }
    const name = String(errorRecord.name ?? '')
    const status = Number(errorRecord.status)
    const message = String(errorRecord.message ?? '').toLowerCase()

    return (
        name === 'AuthRetryableFetchError' ||
        status === 429 ||
        message.includes('database error')
    )
}

async function setupBackendTestUserWithRetry(params: {
    deps: ReturnType<typeof setupDatabaseDeps>
    testUserEmail?: string
    testUserPassword?: string
}): Promise<User> {
    const maxAttempts = 10

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
            return await setupDatabaseTestUser(
                params.deps.db,
                params.testUserEmail,
                params.testUserPassword,
                {
                    adminClient: params.deps.db,
                    preferAdminOnly: true,
                },
            )
        } catch (error) {
            if (
                (!isUserProfileProvisioningDelayError(error) &&
                    !isRetryableAuthSetupError(error)) ||
                attempt === maxAttempts - 1
            ) {
                throw error
            }

            await new Promise((resolve) =>
                setTimeout(resolve, 200 * (attempt + 1)),
            )
        }
    }

    throw new Error('Failed to set up backend test user')
}

async function waitForEntitlementResolutionOk(params: {
    deps: ReturnType<typeof setupDatabaseDeps>
    userId: string
    retries?: number
}): Promise<void> {
    const retries = params.retries ?? 10

    for (let attempt = 0; attempt < retries; attempt += 1) {
        const entitlementResolution =
            await params.deps.storage.user.getEntitlementResolution(
                params.userId,
            )

        if (entitlementResolution.status === 'ok') {
            return
        }

        await new Promise((resolve) => setTimeout(resolve, 100))
    }

    throw new Error(
        `Timed out waiting for entitlement resolution for test user ${params.userId}`,
    )
}

async function waitForRegisteredFunctionPrerequisites(params: {
    deps: ReturnType<typeof setupDatabaseDeps>
    name: string
    input: Record<string, unknown>
}): Promise<void> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < 1_000) {
        if (
            params.name === 'process-twitter-mention' &&
            typeof params.input.tweetId === 'string' &&
            params.input.tweetId.trim().length > 0
        ) {
            const { data, error } = await params.deps.db
                .from('twitter_bot_mentions')
                .select('id')
                .eq('tweet_id', params.input.tweetId)
                .maybeSingle()

            if (error) {
                throw error
            }

            if (data?.id) {
                return
            }
        } else {
            const entityIdCandidate =
                typeof params.input.entity_id === 'string'
                    ? params.input.entity_id
                    : typeof params.input.content_entity_id === 'string'
                      ? params.input.content_entity_id
                      : null

            if (
                (params.name === 'enrich-content' ||
                    params.name === 'index-content' ||
                    params.name === 'auto-tag-content') &&
                entityIdCandidate &&
                entityIdCandidate.trim().length > 0
            ) {
                const entityId = entityIdCandidate
                const { data, error } = await params.deps.db
                    .from('content_entities')
                    .select('id')
                    .eq('id', entityId)
                    .maybeSingle()

                if (error) {
                    throw error
                }

                if (data?.id) {
                    return
                }
            } else {
                return
            }
        }

        await new Promise((resolve) => setTimeout(resolve, 25))
    }
}

let cachedLocalEnv: Record<string, string> | null = null

function loadLocalEnvFile(): Record<string, string> {
    if (cachedLocalEnv) {
        return cachedLocalEnv
    }

    const envPathCandidates = [
        resolve(process.cwd(), 'server/services/local/.env'),
        resolve(process.cwd(), '../server/services/local/.env'),
        resolve(process.cwd(), '../../server/services/local/.env'),
    ]
    const envPath = envPathCandidates.find((path) => existsSync(path))

    if (!envPath) {
        cachedLocalEnv = {}
        return cachedLocalEnv
    }

    const parsed: Record<string, string> = {}
    const lines = readFileSync(envPath, 'utf8').split('\n')

    for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) {
            continue
        }

        const equalsIndex = trimmed.indexOf('=')
        if (equalsIndex === -1) {
            continue
        }

        const key = trimmed.slice(0, equalsIndex).trim()
        const value = trimmed.slice(equalsIndex + 1).trim()
        parsed[key] = value
    }

    cachedLocalEnv = parsed
    return parsed
}

export function ensureBackendTestEnv(): void {
    if (!process.env.MEMEX_FUNCTIONS_TEST_MODE) {
        process.env.MEMEX_FUNCTIONS_TEST_MODE = 'true'
    }

    const localEnv = loadLocalEnvFile()

    const apiUrl =
        process.env.MEMEX_API_URL ||
        process.env.API_URL ||
        localEnv.MEMEX_API_URL ||
        localEnv.API_EXTERNAL_URL
    const serviceRoleKey =
        process.env.SERVICE_ROLE_KEY ||
        process.env.MEMEX_SERVICE_ROLE_KEY ||
        process.env.SECRET_KEY ||
        localEnv.MEMEX_SERVICE_ROLE_KEY ||
        localEnv.SERVICE_ROLE_KEY
    const anonKey =
        process.env.ANON_KEY ||
        process.env.MEMEX_ANON_KEY ||
        localEnv.MEMEX_ANON_KEY ||
        localEnv.ANON_KEY

    if (apiUrl && !process.env.MEMEX_API_URL) {
        process.env.MEMEX_API_URL = apiUrl
    }
    if (serviceRoleKey && !process.env.MEMEX_SERVICE_ROLE_KEY) {
        process.env.MEMEX_SERVICE_ROLE_KEY = serviceRoleKey
    }
    if (anonKey && !process.env.MEMEX_ANON_KEY) {
        process.env.MEMEX_ANON_KEY = anonKey
    }

    if (process.env.MEMEX_API_URL) {
        assertLocalTestTarget(process.env.MEMEX_API_URL)
    }
}

export async function setupBackendTest(
    options: BackendTestOptions = {},
): Promise<BackendTestContext> {
    ensureBackendTestEnv()
    const backgroundTasks = new TestBackgroundTaskTracker()
    registerTestBackgroundTaskTracker(backgroundTasks)
    const initialDeps = setupDatabaseDeps({
        pdfSourceStorageBucket: 'pdf-assets',
        testServiceOverrides: options.testServiceOverrides,
        xSyncConfig: testXSyncConfig,
        services: createTestBackendServices({
            overrides: options.testServiceOverrides,
        }),
    })
    let testUser: User | null = null

    if (!options.skipDataWipe) {
        await clearTestDatabaseData(initialDeps.db)
    }

    if (options.setupTestUser) {
        testUser = await setupBackendTestUserWithRetry({
            deps: initialDeps,
            testUserEmail:
                options.testUserEmail ?? createDefaultBackendTestEmail(),
            testUserPassword: options.testUserPassword,
        })
        await new Promise((resolve) => setTimeout(resolve, 250))
    }

    // Recreate deps so tests execute with a fresh admin client after any user auth setup.
    // The bot workflows capture the OpenRouter and Twitter bot services at setup.
    const deps = setupDatabaseDeps({
        pdfSourceStorageBucket: 'pdf-assets',
        testServiceOverrides: options.testServiceOverrides,
        xSyncConfig: testXSyncConfig,
        services: createTestBackendServices({
            overrides: options.testServiceOverrides,
        }),
    })

    if (testUser) {
        const now = Date.now()
        await upsertTestUserProfileWithRetry({
            deps,
            testUser,
        })

        if (!(await deps.storage.user.userExists(testUser.id))) {
            await deps.storage.user.createUser({
                id: testUser.id,
                email: testUser.email ?? `test_${testUser.id}@example.com`,
                name: testUser.user_metadata?.name ?? null,
                picture: testUser.user_metadata?.avatar_url ?? null,
                entitlements: {
                    createdAt: now,
                    updatedAt: now,
                    status: 'active',
                    usageBalancePaygMicros: 1_200_000,
                    usageBalanceSubscriptionMicros: 0,
                },
                now,
            })
        }

        const currentEntitlement = await deps.storage.user.getEntitlement(
            testUser.id,
        )
        const totalUsageBalanceMicros =
            (currentEntitlement?.usageBalancePaygMicros ?? 0) +
            (currentEntitlement?.usageBalanceSubscriptionMicros ?? 0)

        if (totalUsageBalanceMicros <= 0) {
            await deps.storage.user.updateEntitlement(testUser.id, {
                createdAt: currentEntitlement?.createdAt ?? now,
                updatedAt: now,
                status: 'active',
                usageBalancePaygMicros: 1_200_000,
                usageBalanceSubscriptionMicros: 0,
            })
        }

        await waitForEntitlementResolutionOk({
            deps,
            userId: testUser.id,
        })
    }

    if (options.testServiceOverrides) {
        const overrideServices = createTestBackendServices({
            overrides: options.testServiceOverrides,
        })
        if (options.testServiceOverrides.youtubeTranscripts) {
            deps.services.youtubeTranscripts =
                overrideServices.youtubeTranscripts
        }
        if (options.testServiceOverrides.youtubeChannels) {
            deps.services.youtubeChannels = overrideServices.youtubeChannels
        }
        if (options.testServiceOverrides.facebook) {
            deps.services.facebook = overrideServices.facebook
        }
        if (options.testServiceOverrides.tiktok) {
            deps.services.tiktok = overrideServices.tiktok
        }
        if (options.testServiceOverrides.reddit) {
            deps.services.reddit = overrideServices.reddit
        }
        if (options.testServiceOverrides.scrapers) {
            deps.services.scrapers = overrideServices.scrapers
        }
        if (options.testServiceOverrides.airtable) {
            deps.services.airtable = overrideServices.airtable
        }
        if (options.testServiceOverrides.assemblyAI) {
            deps.services.assemblyAI = overrideServices.assemblyAI
        }
        if (options.testServiceOverrides.mediaTranscription) {
            deps.services.mediaTranscription =
                overrideServices.mediaTranscription
        }
        if (options.testServiceOverrides.stripe) {
            deps.services.stripe = overrideServices.stripe
        }
        if (options.testServiceOverrides.revenueCat) {
            deps.services.revenueCat = overrideServices.revenueCat
        }
    }

    const buildFunctionDeps = (
        userId: string | null,
        request?: MockRequest,
    ): WrapperDeps & {
        invokeRegisteredFunction: (
            name: string,
            input: Record<string, unknown>,
            options?: {
                userId?: string | null
            },
        ) => Promise<unknown>
    } => {
        const functionDeps: WrapperDeps & {
            invokeRegisteredFunction: (
                name: string,
                input: Record<string, unknown>,
                options?: {
                    userId?: string | null
                },
            ) => Promise<unknown>
        } = {
            ...deps,
            request: createMockRequest(request) as unknown as Request,
            userId,
            getApiUrl: () => process.env.MEMEX_API_URL || '',
            backgroundTaskTracker: backgroundTasks,
            invokeFunction: async (name, input) => {
                await waitForRegisteredFunctionPrerequisites({
                    deps,
                    name,
                    input: input as Record<string, unknown>,
                })
                await new Promise((resolve) => setTimeout(resolve, 25))
                const nestedDeps = buildFunctionDeps(userId)
                return invokeDirectFunction(
                    name as never,
                    (input ?? {}) as never,
                    nestedDeps,
                ) as never
            },
            invokeRegisteredFunction: async (
                name: string,
                input: Record<string, unknown>,
                options?: {
                    userId?: string | null
                },
            ) => {
                await waitForRegisteredFunctionPrerequisites({
                    deps,
                    name,
                    input,
                })
                await new Promise((resolve) => setTimeout(resolve, 25))
                const nestedDeps = buildFunctionDeps(options?.userId ?? userId)
                return invokeDirectFunction(
                    name as never,
                    (input ?? {}) as never,
                    nestedDeps,
                )
            },
        }

        return functionDeps
    }

    const callFunction = async <Input, Output>(
        fn: EdgeHandler<Input, Output>,
        input: Input,
        callOptions?: { userId?: string | null },
    ): Promise<Output> => {
        const functionDeps = buildFunctionDeps(callOptions?.userId ?? null)

        const result = await fn(input, functionDeps)
        if (result instanceof Response) {
            return (await result.json()) as Output
        }
        return result as Output
    }

    const invokeRegisteredFunction = async (
        name: string,
        input: Record<string, unknown>,
        options?: { userId?: string | null },
    ): Promise<unknown> => {
        const functionDeps = buildFunctionDeps(options?.userId ?? null)
        return functionDeps.invokeRegisteredFunction(name, input, options)
    }

    const callOnRequestFunction = async <Input, Output>(
        fn: EdgeHandler<Input, Output>,
        req: MockRequest,
        callOptions?: { userId?: string | null },
    ): Promise<{
        status: number
        body: unknown
        headers: Record<string, string>
    }> => {
        const mockRequest = createMockRequest(req)
        const mockResponse = createMockResponse()

        const functionDeps = buildFunctionDeps(callOptions?.userId ?? null, req)

        // Pass the body as the handler's input. Its request is a separate mock
        // created from req by buildFunctionDeps.
        const payload = (req.body !== undefined ? req.body : {}) as Input
        mockRequest.body = payload

        const result = await fn(payload, functionDeps)

        if (result instanceof Response) {
            const responseHeaders: Record<string, string> = {}
            result.headers.forEach((value, key) => {
                responseHeaders[key] = value
            })
            return {
                status: result.status,
                body: await result.json().catch(() => null),
                headers: responseHeaders,
            }
        }

        return {
            status: (mockResponse as MockResponse)._status ?? 200,
            body: result,
            headers: (mockResponse as MockResponse)._headers ?? {},
        }
    }

    return {
        deps,
        testUser,
        backgroundTasks,
        callFunction,
        invokeRegisteredFunction,
        callOnRequestFunction,
    }
}
