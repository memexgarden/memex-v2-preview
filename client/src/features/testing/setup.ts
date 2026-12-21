import type {
    BackgroundContextType,
    BackgroundModuleRemoteInterfaces,
} from '@/background-worker/types'
import type {
    CSContextType,
    ContentScriptRemoteInterface,
} from '@/content-script/types'
import { setupStorage } from '@/storage'
import { setupBackgroundTestServices } from '@/services/background/tests'
import { setupBackgroundModules } from '@/background-worker/modules'
import { setupContentScriptTestServices } from '@/services/content-script/tests'
import { MockWebExtAPIs } from '@/setup/web-ext-apis-mock'
import {
    assertLocalTestTarget,
    clearTestDatabaseData,
    setupDatabaseTestUser,
    type MemexTestOptions,
} from '@app/common/features/testing/database'
import type {
    OptionsContextType,
    OptionsScriptRemoteInterface,
} from '@/options-script/types'
import { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import { OptionsScriptGlobalUILogic } from '../global-ui-state/ui/options-script-logic'
import { DirectRpcTransport } from '../web-extension-rpc/transports/direct'
import { createRpcClient } from '../web-extension-rpc'
import { createClient } from '@supabase/supabase-js'
import { createDatabaseService } from '@app/common/storage/database-service'
import { UsersStorage } from '@app/common/features/users/storage'
import { LibraryResourceStorage } from '@app/common/features/library-resources/storage'
import {
    PageInteractionsStorage,
    type SearchRetrievalExecutor,
} from '@app/common/features/page-interactions/storage'
import { composePageInteractionsStorage } from '@app/common/features/page-interactions/logic'
import type {
    CommonDatabase,
    CommonDatabaseClient,
} from '@app/common/storage/database-client-types'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import type { CloudFunctionRequestHeadersProvider } from '@app/common/features/cloud-functions/services/types'
import {
    MEMEX_TEST_FIXTURE_BUNDLE_HEADER,
    MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY,
} from '@app/common/features/cloud-functions/services/constants'
import { TestCloudFunctionsService } from '@app/common/features/cloud-functions/services/test'
import {
    registerTestBackgroundTaskTracker,
    TestBackgroundTaskTracker,
} from './background-task-tracker'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'

export interface WebExtensionTestContext {
    scripts: {
        content: CSContextType
        options: OptionsContextType
        background: BackgroundContextType
    }
    webExtAPIs: MockWebExtAPIs
    db: CommonDatabaseClient
    adminDb: CommonDatabaseClient
    backgroundTasks: TestBackgroundTaskTracker
    directFunctionServices: Record<string, unknown> | null
}

export interface WebExtensionTestOptions extends MemexTestOptions {
    searchRetrievalExecutor?: SearchRetrievalExecutor
    useRealCloudFunctions?: boolean
    useDirectFunctionInvocation?: boolean
    getFunctionRequestHeaders?: CloudFunctionRequestHeadersProvider
    seedTestUserProfile?: boolean
}

function isUserProfileProvisioningDelayError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    return String((error as { message?: unknown }).message ?? '').includes(
        'user_profiles_id_fkey',
    )
}

async function seedTestUserProfileWithRetry(params: {
    storage: ReturnType<typeof setupStorage>
    testUser: {
        id: string
        email?: string | null
    }
}): Promise<void> {
    const retries = 10

    for (let attempt = 0; attempt < retries; attempt += 1) {
        try {
            const existingUser = await params.storage.user.getUser(
                params.testUser.id,
            )
            if (!existingUser) {
                await params.storage.user.createUser({
                    id: params.testUser.id,
                    email:
                        params.testUser.email ??
                        `test-user-${params.testUser.id}@memex.test`,
                    featurebaseJwtToken: 'featurebase-token',
                })
            } else if (!existingUser.featurebaseJwtToken) {
                await params.storage.user.updateUser(params.testUser.id, {
                    featurebaseJwtToken: 'featurebase-token',
                })
            }

            return
        } catch (error) {
            if (
                !isUserProfileProvisioningDelayError(error) ||
                attempt === retries - 1
            ) {
                throw error
            }

            await new Promise((resolve) => setTimeout(resolve, 200))
        }
    }
}

type GlobalWithTestFunctionHeaders = typeof globalThis & {
    [MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY]?:
        | CloudFunctionRequestHeadersProvider
        | undefined
}

let cachedLocalEnv: Record<string, string> | null = null
let directInvocationModulesPromise: Promise<{
    createTestBackendWorkflows: (options: {
        db: CommonDatabaseClient
        storage: unknown
        services: unknown
        getServerTimestamp: () => number
    }) => Record<string, unknown>
    createBackendStorage: (options: {
        initDb: () => null
        db: CommonDatabaseClient
        getServerTimestamp: () => number
    }) => unknown
    createTestFunctionServices: (options?: {
        fixtureBundleId?: string | null
        db?: CommonDatabaseClient
    }) => unknown
    invokeDirectFunction: (
        name: string,
        input: Record<string, unknown>,
        deps: Record<string, unknown>,
    ) => Promise<unknown>
    invokeDirectStreamFunction: (
        name: string,
        input: Record<string, unknown>,
        deps: Record<string, unknown>,
    ) => Promise<Response>
    isRegisteredStreamFunctionName: (name: string) => boolean
    isRegisteredUnaryFunctionName: (name: string) => boolean
}> | null = null
const nullStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
}

function findRepoRoot(): string {
    const currentDir = resolve('.')
    const candidateDirs = [
        currentDir,
        resolve(currentDir, '..'),
        resolve(currentDir, '../..'),
        resolve(currentDir, '../../..'),
    ]

    return (
        candidateDirs.find(
            (dir) =>
                existsSync(resolve(dir, 'server/package.json')) &&
                existsSync(resolve(dir, 'client/package.json')),
        ) ?? currentDir
    )
}

function loadLocalEnv(): Record<string, string> {
    if (cachedLocalEnv) {
        return cachedLocalEnv
    }

    const currentDir = resolve('.')
    const envPathCandidates = [
        resolve(currentDir, 'server/services/local/.env'),
        resolve(currentDir, '../server/services/local/.env'),
        resolve(currentDir, '../../server/services/local/.env'),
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

async function importRepoModule(pathFromRoot: string): Promise<unknown> {
    return import(pathToFileURL(resolve(findRepoRoot(), pathFromRoot)).href)
}

async function loadDirectInvocationModules() {
    if (!directInvocationModulesPromise) {
        directInvocationModulesPromise = Promise.all([
            importRepoModule('server/src/storage/index.ts'),
            importRepoModule('server/src/functions/test-services.ts'),
            importRepoModule('server/src/functions/direct-invoke.ts'),
            importRepoModule('server/src/functions/registry.ts'),
            importRepoModule('server/src/features/testing/workflows.ts'),
        ]).then(
            ([
                storageModule,
                servicesModule,
                invokeModule,
                registryModule,
                workflowsModule,
            ]) => ({
                createTestBackendWorkflows: (
                    workflowsModule as {
                        createTestBackendWorkflows: (options: {
                            db: CommonDatabaseClient
                            storage: unknown
                            services: unknown
                            getServerTimestamp: () => number
                        }) => Record<string, unknown>
                    }
                ).createTestBackendWorkflows,
                createBackendStorage: (
                    storageModule as {
                        createBackendStorage: (options: {
                            initDb: () => null
                            db: CommonDatabaseClient
                            getServerTimestamp: () => number
                        }) => unknown
                    }
                ).createBackendStorage,
                createTestFunctionServices: (
                    servicesModule as {
                        createTestFunctionServices: (options?: {
                            fixtureBundleId?: string | null
                            db?: CommonDatabaseClient
                        }) => unknown
                    }
                ).createTestFunctionServices,
                invokeDirectFunction: (
                    invokeModule as {
                        invokeDirectFunction: (
                            name: string,
                            input: Record<string, unknown>,
                            deps: Record<string, unknown>,
                        ) => Promise<unknown>
                    }
                ).invokeDirectFunction,
                invokeDirectStreamFunction: (
                    invokeModule as {
                        invokeDirectStreamFunction: (
                            name: string,
                            input: Record<string, unknown>,
                            deps: Record<string, unknown>,
                        ) => Promise<Response>
                    }
                ).invokeDirectStreamFunction,
                isRegisteredStreamFunctionName: (
                    registryModule as {
                        isRegisteredStreamFunctionName: (
                            name: string,
                        ) => boolean
                    }
                ).isRegisteredStreamFunctionName,
                isRegisteredUnaryFunctionName: (
                    registryModule as {
                        isRegisteredUnaryFunctionName: (name: string) => boolean
                    }
                ).isRegisteredUnaryFunctionName,
            }),
        )
    }

    return directInvocationModulesPromise
}

export function getTestBackendConfig(): {
    url: string
    serviceRoleKey: string | null
    anonKey: string | null
} {
    const isJwtLike = (value: string | null | undefined): value is string =>
        typeof value === 'string' && value.split('.').length === 3

    const localEnv = loadLocalEnv()
    const url =
        process.env.VITE_MEMEX_URL ||
        process.env.MEMEX_API_URL ||
        process.env.API_URL ||
        localEnv.MEMEX_API_URL ||
        localEnv.API_EXTERNAL_URL ||
        'http://127.0.0.1:54321'
    const serviceRoleKey =
        process.env.SERVICE_ROLE_KEY ||
        process.env.MEMEX_SERVICE_ROLE_KEY ||
        process.env.SECRET_KEY ||
        localEnv.MEMEX_SERVICE_ROLE_KEY ||
        localEnv.SERVICE_ROLE_KEY ||
        null
    const anonJwtKeyCandidates = [
        process.env.ANON_KEY,
        process.env.VITE_MEMEX_PUBLISHABLE_KEY,
        process.env.MEMEX_ANON_KEY,
        localEnv.MEMEX_ANON_KEY,
        localEnv.ANON_KEY,
    ]
    const anonJwtKey =
        anonJwtKeyCandidates.find((value) => isJwtLike(value)) ?? null
    let anonKey = anonJwtKey || process.env.PUBLISHABLE_KEY || null

    const isLocalUrl = url.includes('127.0.0.1') || url.includes('localhost')
    if (isLocalUrl && anonKey) {
        try {
            const [encodedHeader] = anonKey.split('.')
            const decodedHeader = JSON.parse(
                Buffer.from(encodedHeader, 'base64url').toString('utf8'),
            ) as { alg?: string }
            if (decodedHeader.alg === 'ES256') {
                const jwtSecret =
                    'super-secret-jwt-token-with-at-least-32-characters-long'
                const encodeBase64Url = (value: string): string =>
                    Buffer.from(value, 'utf8').toString('base64url')
                const encodedNewHeader = encodeBase64Url(
                    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
                )
                const encodedPayload = encodeBase64Url(
                    JSON.stringify({
                        iss: 'memex',
                        role: 'anon',
                        exp: 1983812996,
                    }),
                )
                const signingInput = `${encodedNewHeader}.${encodedPayload}`
                const signature = createHmac('sha256', jwtSecret)
                    .update(signingInput)
                    .digest('base64url')
                anonKey = `${signingInput}.${signature}`
            }
        } catch {
            // Keep resolved anonKey as-is when decoding or signing fails.
        }
    }

    assertLocalTestTarget(url)

    return { url, serviceRoleKey, anonKey }
}

export async function setupWebExtensionTest(
    options: WebExtensionTestOptions,
): Promise<WebExtensionTestContext> {
    if (!process.env.MEMEX_FUNCTIONS_TEST_MODE) {
        process.env.MEMEX_FUNCTIONS_TEST_MODE = 'true'
    }

    const shouldUseDirectFunctionInvocation =
        options.useDirectFunctionInvocation ?? !options.useRealCloudFunctions
    const globalWithTestFunctionHeaders =
        globalThis as GlobalWithTestFunctionHeaders
    if (options.getFunctionRequestHeaders) {
        globalWithTestFunctionHeaders[MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY] =
            options.getFunctionRequestHeaders
    } else {
        delete globalWithTestFunctionHeaders[
            MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY
        ]
    }

    const _webExtAPIs = new MockWebExtAPIs()
    const webExtAPIs = _webExtAPIs as unknown as typeof chrome
    const backgroundTasks = new TestBackgroundTaskTracker()
    registerTestBackgroundTaskTracker(backgroundTasks)
    const { url, serviceRoleKey, anonKey } = getTestBackendConfig()
    const suffix = Math.random().toString(36).slice(2, 10)
    const adminDb: CommonDatabaseClient = createClient<CommonDatabase>(
        url,
        serviceRoleKey ?? anonKey ?? 'anon',
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
                storage: nullStorage,
                storageKey: `memex-admin-test-${suffix}`,
            },
        },
    )
    const db: CommonDatabaseClient = createClient<CommonDatabase>(
        url,
        anonKey ?? serviceRoleKey ?? 'anon',
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
                storageKey: `memex-auth-test-${suffix}`,
            },
        },
    )

    if (!options.skipDataWipe) {
        await clearTestDatabaseData(adminDb)
    }

    const rpcTransport = new DirectRpcTransport()
    const contentScriptRpcClient =
        createRpcClient<ContentScriptRemoteInterface>(rpcTransport)
    const optionsScriptRpcClient =
        createRpcClient<OptionsScriptRemoteInterface>(rpcTransport)

    const publishableKey = anonKey ?? serviceRoleKey ?? ''
    const services = setupBackgroundTestServices(
        {
            webExtAPIs,
            getPublishableKey: () => publishableKey,
            db,
            getApiUrl: () => url,
            getFunctionsUrl: () => url,
            getFunctionRequestHeaders: options.getFunctionRequestHeaders,
            contentScriptRpcClient,
            optionsScriptRpcClient,
        },
        {
            useRealCloudFunctions: options.useRealCloudFunctions,
        },
    )

    const storage = setupStorage({
        database: createDatabaseService(adminDb),
    })
    if (options.searchRetrievalExecutor) {
        storage.pageInteractions = composePageInteractionsStorage(
            new PageInteractionsStorage(
                { storage: adminDb },
                options.searchRetrievalExecutor,
            ),
        )
    }

    let buildDirectDeps:
        | ((requestOptions?: {
              signal?: AbortSignal
          }) => Promise<Record<string, unknown>>)
        | null = null
    let directFunctionServices: Record<string, unknown> | null = null
    if (
        shouldUseDirectFunctionInvocation &&
        services.cloudFunctions instanceof TestCloudFunctionsService
    ) {
        const {
            createTestBackendWorkflows,
            createBackendStorage,
            createTestFunctionServices,
            invokeDirectFunction,
            invokeDirectStreamFunction,
            isRegisteredStreamFunctionName,
            isRegisteredUnaryFunctionName,
        } = await loadDirectInvocationModules()
        const testHeaders = options.getFunctionRequestHeaders?.() ?? {}
        const fixtureBundleId =
            testHeaders[MEMEX_TEST_FIXTURE_BUNDLE_HEADER] ?? null
        const backendStorage = createBackendStorage({
            initDb: () => null,
            db: adminDb,
            getServerTimestamp: () => Date.now(),
        })
        const backendServices = createTestFunctionServices({
            fixtureBundleId,
            db: adminDb,
        })
        directFunctionServices = backendServices as Record<string, unknown>

        const createInvokeResult = async (
            name: string,
            input: Record<string, unknown>,
            requestOptions?: { signal?: AbortSignal },
        ) => {
            if (name === 'fetch-favicon') {
                return {
                    data: {
                        status: 'not-found',
                        domain:
                            typeof input.domain === 'string'
                                ? input.domain
                                : '',
                    },
                    error: null,
                }
            }

            if (!isRegisteredUnaryFunctionName(name)) {
                return adminDb.functions.invoke(name, {
                    body: input,
                })
            }

            const nestedDeps = await buildDirectDepsImpl(requestOptions)
            try {
                const data = await invokeDirectFunction(
                    name,
                    input as never,
                    nestedDeps,
                )
                return {
                    data,
                    error: null,
                }
            } catch (error) {
                return {
                    data: null,
                    error,
                }
            }
        }

        const directInvokeFunctions = new Proxy(adminDb.functions, {
            get(target, property, receiver) {
                if (property !== 'invoke') {
                    return Reflect.get(target, property, receiver)
                }

                return async (
                    name: string,
                    options?: {
                        body?: Record<string, unknown>
                        [key: string]: unknown
                    },
                ) => createInvokeResult(name, options?.body ?? {})
            },
        })
        const directInvokeDb = new Proxy(adminDb, {
            get(target, property, receiver) {
                if (property === 'functions') {
                    return directInvokeFunctions
                }
                return Reflect.get(target, property, receiver)
            },
        }) as CommonDatabaseClient

        const getServerTimestamp = () => Date.now()
        const backendWorkflows = createTestBackendWorkflows({
            db: directInvokeDb,
            storage: backendStorage,
            services: backendServices,
            getServerTimestamp,
        })

        const buildDirectDepsImpl = async (requestOptions?: {
            signal?: AbortSignal
        }) => {
            const {
                data: { session },
            } = await db.auth.getSession()

            return {
                ...backendWorkflows,
                db: directInvokeDb,
                storage: backendStorage,
                services: backendServices,
                getServerTimestamp,
                getApiUrl: () => url,
                request: new Request(`${url}/functions/direct-test`, {
                    signal: requestOptions?.signal,
                }),
                userId: session?.user?.id ?? null,
                fixtureBundleId,
                backgroundTaskTracker: backgroundTasks,
                invokeFunction: async (
                    name: string,
                    input: Record<string, unknown>,
                ) => {
                    if (!isRegisteredUnaryFunctionName(name)) {
                        return {}
                    }

                    const nestedDeps = await buildDirectDepsImpl(requestOptions)
                    return invokeDirectFunction(
                        name,
                        (input ?? {}) as never,
                        nestedDeps,
                    )
                },
                invokeRegisteredFunction: async (
                    name: string,
                    input: Record<string, unknown>,
                ) => {
                    if (!isRegisteredUnaryFunctionName(name)) {
                        return {}
                    }

                    const nestedDeps = await buildDirectDepsImpl(requestOptions)
                    return invokeDirectFunction(
                        name,
                        (input ?? {}) as never,
                        nestedDeps,
                    )
                },
            }
        }
        buildDirectDeps = buildDirectDepsImpl

        if (shouldUseDirectFunctionInvocation) {
            const buildDeps = buildDirectDepsImpl

            services.cloudFunctions.setDirectInvocationAdapter({
                callFunction: async ({ name, input }) => {
                    if (!isRegisteredUnaryFunctionName(name)) {
                        return {}
                    }

                    const deps = await buildDeps()
                    return invokeDirectFunction(
                        name,
                        (input ?? {}) as never,
                        deps,
                    )
                },
                streamCall: async ({ name, input, signal }) => {
                    if (!isRegisteredStreamFunctionName(name)) {
                        return {
                            data: undefined,
                            stream: {
                                async *[Symbol.asyncIterator]() {
                                    yield* []
                                },
                            },
                        }
                    }

                    const deps = await buildDeps({ signal })
                    const response = await invokeDirectStreamFunction(
                        name,
                        (input ?? {}) as never,
                        deps,
                    )

                    const body = response.body
                    if (!body) {
                        return {
                            data: undefined,
                            stream: {
                                async *[Symbol.asyncIterator]() {
                                    yield* []
                                },
                            },
                        }
                    }

                    const stream = {
                        async *[Symbol.asyncIterator]() {
                            const reader = body.getReader()
                            const decoder = new TextDecoder()
                            let buffer = ''
                            try {
                                while (true) {
                                    const { done, value } = await reader.read()
                                    if (done) {
                                        break
                                    }
                                    buffer += decoder.decode(value, {
                                        stream: true,
                                    })
                                    const lines = buffer.split('\n')
                                    buffer = lines.pop() ?? ''
                                    for (const line of lines) {
                                        const trimmed = line.trim()
                                        if (!trimmed) {
                                            continue
                                        }
                                        const parsed = JSON.parse(trimmed) as {
                                            content?: string
                                            done?: boolean
                                            error?: string
                                        }
                                        if (parsed.error) {
                                            throw new Error(parsed.error)
                                        }
                                        if (parsed.done) {
                                            return
                                        }
                                        if (
                                            typeof parsed.content === 'string'
                                        ) {
                                            yield parsed.content
                                        }
                                    }
                                }
                            } finally {
                                reader.releaseLock()
                            }
                        },
                    }

                    return {
                        data: undefined,
                        stream,
                    }
                },
                streamJsonCall: async ({ name, input, signal }) => {
                    if (!isRegisteredStreamFunctionName(name)) {
                        return {
                            data: undefined,
                            stream: {
                                async *[Symbol.asyncIterator]() {
                                    yield* []
                                },
                            },
                        }
                    }

                    const deps = await buildDeps({ signal })
                    const response = await invokeDirectStreamFunction(
                        name,
                        (input ?? {}) as never,
                        deps,
                    )

                    const body = response.body
                    if (!body) {
                        return {
                            data: undefined,
                            stream: {
                                async *[Symbol.asyncIterator]() {
                                    yield* []
                                },
                            },
                        }
                    }

                    const stream = {
                        async *[Symbol.asyncIterator]() {
                            const reader = body.getReader()
                            const decoder = new TextDecoder()
                            let buffer = ''
                            try {
                                while (true) {
                                    const { done, value } = await reader.read()
                                    if (done) {
                                        break
                                    }
                                    buffer += decoder.decode(value, {
                                        stream: true,
                                    })
                                    const lines = buffer.split('\n')
                                    buffer = lines.pop() ?? ''
                                    for (const line of lines) {
                                        const trimmed = line.trim()
                                        if (!trimmed) {
                                            continue
                                        }
                                        const parsed = JSON.parse(trimmed) as {
                                            done?: boolean
                                            error?: string
                                        }
                                        if (parsed.error) {
                                            throw new Error(parsed.error)
                                        }
                                        if (parsed.done) {
                                            continue
                                        }
                                        yield parsed
                                    }
                                }
                            } finally {
                                reader.releaseLock()
                            }
                        },
                    }

                    return {
                        data: undefined,
                        stream,
                    }
                },
            })
        }
    }

    const modules = setupBackgroundModules({
        webExtAPIs,
        services,
        storage,
        contentScriptRpcClient,
        optionsScriptRpcClient,
    })

    if (options.setupTestUser) {
        const testUser = await setupDatabaseTestUser(
            db,
            options.testUserEmail,
            options.testUserPassword,
            {
                adminClient: adminDb,
            },
        )
        if (options.seedTestUserProfile && testUser?.email) {
            await seedTestUserProfileWithRetry({
                storage,
                testUser,
            })
        }
    }
    const authenticatedUserStorage = new UsersStorage({ storage: db })
    storage.user.getPageUserProfile =
        authenticatedUserStorage.getPageUserProfile.bind(
            authenticatedUserStorage,
        )
    storage.user.getCurrentUserProfileVersion =
        authenticatedUserStorage.getCurrentUserProfileVersion.bind(
            authenticatedUserStorage,
        )
    storage.user.getCurrentUserMemexHandle =
        authenticatedUserStorage.getCurrentUserMemexHandle.bind(
            authenticatedUserStorage,
        )
    storage.user.getCurrentUserEntitlement =
        authenticatedUserStorage.getCurrentUserEntitlement.bind(
            authenticatedUserStorage,
        )
    storage.user.getCurrentUserSettings =
        authenticatedUserStorage.getCurrentUserSettings.bind(
            authenticatedUserStorage,
        )
    const authenticatedPageStorage = new PageInteractionsStorage({
        storage: db,
    })
    storage.pageInteractions.getCurrentUserPageAnnotations =
        authenticatedPageStorage.getCurrentUserPageAnnotations
    storage.pageInteractions.getSocialPageAnnotations =
        authenticatedPageStorage.getSocialPageAnnotations
    const authenticatedLibraryStorage = new LibraryResourceStorage({
        storage: db,
    })
    storage.libraryResources.listResources =
        authenticatedLibraryStorage.listResources.bind(
            authenticatedLibraryStorage,
        )
    const backgroundModules = modules
    const backgroundStorage = storage
    for (const module of Object.values(backgroundModules)) {
        Object.assign(
            module,
            Object.fromEntries(
                Object.entries(module.remoteInterface).map(
                    ([name, remoteMethod]) => {
                        const method: unknown = Reflect.get(module, name)
                        return [
                            name,
                            typeof method === 'function'
                                ? method.bind(module)
                                : remoteMethod,
                        ]
                    },
                ),
            ),
        )
    }
    const backgroundRemoteModules = Object.fromEntries(
        Object.entries(backgroundModules).map(([name, module]) => [
            name,
            new Proxy(module.remoteInterface, {
                get(target, property, receiver) {
                    return Reflect.has(module, property)
                        ? Reflect.get(module, property)
                        : Reflect.get(target, property, receiver)
                },
                getOwnPropertyDescriptor(target, property) {
                    return (
                        Reflect.getOwnPropertyDescriptor(module, property) ??
                        Reflect.getOwnPropertyDescriptor(target, property)
                    )
                },
                defineProperty(target, property, descriptor) {
                    return (
                        Reflect.defineProperty(module, property, descriptor) &&
                        Reflect.defineProperty(target, property, descriptor)
                    )
                },
            }),
        ]),
    ) as BackgroundModuleRemoteInterfaces
    const contentScriptServices = setupContentScriptTestServices({
        webExtAPIs,
        window: globalThis.window,
        runtimeConfig: services.runtimeConfig,
        document:
            typeof document !== 'undefined'
                ? document
                : ({} as unknown as Document),
        bgModules: backgroundRemoteModules,
    })
    const optionsGlobalLogic = new OptionsScriptGlobalUILogic(
        {
            bgModules: backgroundRemoteModules,
            services: contentScriptServices,
            rpcTransport,
        },
        { closeTab: () => {} },
    )
    const contentGlobalLogic = new ContentScriptGlobalUILogic(
        {
            bgModules: backgroundRemoteModules,
            services: contentScriptServices,
            rpcTransport,
        },
        { unmountContentScript: () => {} },
    )
    const uiCapabilities = createAppUICapabilities()

    return {
        db,
        adminDb,
        webExtAPIs: _webExtAPIs,
        backgroundTasks,
        directFunctionServices,
        scripts: {
            background: {
                modules: backgroundModules,
                storage: backgroundStorage,
                services,
                contentScriptRpcClient,
                optionsScriptRpcClient,
            },
            content: {
                uiCapabilities,
                bgModules: backgroundRemoteModules,
                events: contentGlobalLogic.events,
                services: contentScriptServices,
                globalLogic: contentGlobalLogic,
                get globalState() {
                    return contentGlobalLogic.state
                },
            },
            options: {
                uiCapabilities,
                storage: backgroundStorage,
                bgModules: backgroundRemoteModules,
                services: contentScriptServices,
                events: optionsGlobalLogic.events,
                globalLogic: optionsGlobalLogic,
                get globalState() {
                    return optionsGlobalLogic.state
                },
            },
        },
    }
}
