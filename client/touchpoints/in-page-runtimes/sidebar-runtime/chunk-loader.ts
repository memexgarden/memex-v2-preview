import {
    MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
    type MobileSidebarChunksRequestMessage,
} from '@/features/mobile-browser/ui/mobile-browser-messages'

// The module registry the sidebar runtime's chunks run in. The core script's
// prelude (`chunk-registry-prelude.ts`) installs it before any chunk, and the
// core configures it once it boots. The build wraps each CommonJS chunk as
//
//   globalThis.__memexSidebarChunks.define("<id>", function (require, exports, module) { … })
//
// (`build-config/in-page-runtimes/mobile-chunk-loader-plugin.ts`), so the app
// can inject chunks with `injectJavaScript`, which a page's CSP cannot block.
// A dynamic import in a chunk becomes `import("<id>")`: the registry asks the
// app for the missing chunks and their static dependencies, and the app
// injects them and calls `completeRequest`, or calls `failRequest`.

/**
 * The build plugin's default list of external module IDs that a caller can
 * supply with `registerSharedModules`. The sidebar runtime build uses an
 * empty list and bundles the core and drawer together.
 */
export const SIDEBAR_RUNTIME_SHARED_MODULE_IDS = [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
] as const

export type SidebarRuntimeSharedModuleId =
    (typeof SIDEBAR_RUNTIME_SHARED_MODULE_IDS)[number]

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000

export type SidebarChunkRequire = (specifier: string) => unknown

export interface SidebarChunkModule {
    exports: unknown
}

export type SidebarChunkFactory = (
    require: SidebarChunkRequire,
    exports: unknown,
    module: SidebarChunkModule,
) => void

export interface SidebarChunkRegistry {
    readonly runtimeVersion: string | undefined
    /** Sets how the registry asks the app for chunks. */
    configure(options: SidebarChunkRegistryOptions): void
    /** Registers external modules that chunks can require. */
    registerSharedModules(
        modules: Partial<Record<SidebarRuntimeSharedModuleId, unknown>>,
    ): void
    /** The core entry wrapper sets the static chunk graph before it runs. */
    setChunkGraph(graph: Record<string, string[]>): void
    /** A chunk script registers its factory. The first definition wins. */
    define(chunkId: string, factory: SidebarChunkFactory): void
    /** Resolves a shared module, or a chunk relative to `fromChunkId`. */
    require(fromChunkId: string, specifier: string): unknown
    /** Loads a chunk and its static dependencies, then runs it. */
    import(chunkId: string): Promise<unknown>
    /** Runs the core entry once its static dependencies are defined. */
    runEntry(entryChunkId: string): unknown
    /** The app injected a request's chunks. */
    completeRequest(requestId: string): void
    /** The app could not load a request's chunks. */
    failRequest(requestId: string, message: string): void
    /** Rejects pending loads, forgets every chunk and removes the global. */
    reset(): void
}

export interface SidebarChunkRegistryOptions {
    runtimeVersion?: string
    /** Sends a chunk request to the app. */
    postMessage(message: MobileSidebarChunksRequestMessage): void
    requestTimeoutMs?: number
    createRequestId?: () => string
}

export type SidebarChunkRegistryGlobal = typeof globalThis & {
    __memexSidebarChunks?: SidebarChunkRegistry
}

interface PendingChunk {
    promise: Promise<void>
    resolve(): void
    reject(error: Error): void
    requestId: string
}

interface PendingRequest {
    chunkIds: string[]
    timer: ReturnType<typeof setTimeout>
}

function resolveChunkSpecifier(fromChunkId: string, specifier: string) {
    const parts = fromChunkId.split('/').slice(0, -1)
    for (const part of specifier.split('/')) {
        if (part === '..') {
            parts.pop()
        } else if (part !== '.' && part !== '') {
            parts.push(part)
        }
    }
    return parts.join('/')
}

function isRelativeSpecifier(specifier: string) {
    return specifier.startsWith('./') || specifier.startsWith('../')
}

export function createSidebarChunkRegistry(
    initialOptions: SidebarChunkRegistryOptions,
): SidebarChunkRegistry {
    let options = initialOptions
    const getRequestTimeoutMs = () =>
        options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    const createRequestId = () =>
        options.createRequestId?.() ??
        `sidebar-chunks:${Date.now()}:${Math.random().toString(36).slice(2)}`
    let sharedModules = new Map<string, unknown>()
    let factories = new Map<string, SidebarChunkFactory>()
    let modules = new Map<string, SidebarChunkModule>()
    let chunkGraph: Record<string, string[]> | null = null
    let pendingChunks = new Map<string, PendingChunk>()
    let pendingRequests = new Map<string, PendingRequest>()

    const requireChunk = (chunkId: string): unknown => {
        const loaded = modules.get(chunkId)
        if (loaded) {
            // A circular require gets the exports filled in so far.
            return loaded.exports
        }
        const factory = factories.get(chunkId)
        if (!factory) {
            throw new Error(`Sidebar chunk "${chunkId}" is not loaded`)
        }
        const module: SidebarChunkModule = { exports: {} }
        modules.set(chunkId, module)
        try {
            factory(
                (specifier) => registry.require(chunkId, specifier),
                module.exports,
                module,
            )
        } catch (error) {
            modules.delete(chunkId)
            throw error
        }
        return module.exports
    }

    /** The chunk and every chunk it statically requires, transitively. */
    const getStaticClosure = (chunkId: string): string[] => {
        const closure: string[] = []
        const visit = (id: string) => {
            if (closure.includes(id)) {
                return
            }
            closure.push(id)
            for (const dependency of chunkGraph?.[id] ?? []) {
                visit(dependency)
            }
        }
        visit(chunkId)
        return closure
    }

    const settleRequest = (
        requestId: string,
        getError: (chunkId: string) => Error | null,
    ) => {
        const request = pendingRequests.get(requestId)
        if (!request) {
            return
        }
        clearTimeout(request.timer)
        pendingRequests.delete(requestId)
        for (const chunkId of request.chunkIds) {
            const pending = pendingChunks.get(chunkId)
            if (!pending || pending.requestId !== requestId) {
                continue
            }
            const error = getError(chunkId)
            if (error) {
                pendingChunks.delete(chunkId)
                pending.reject(error)
            }
        }
    }

    const failRequest = (requestId: string, message: string) => {
        settleRequest(
            requestId,
            (chunkId) =>
                new Error(
                    `Could not load sidebar chunk "${chunkId}": ${message}`,
                ),
        )
    }

    const requestChunks = (chunkIds: string[]): Promise<void> => {
        const toRequest = chunkIds.filter((id) => !pendingChunks.has(id))
        const requestId = createRequestId()
        for (const chunkId of toRequest) {
            let resolve!: () => void
            let reject!: (error: Error) => void
            const promise = new Promise<void>((res, rej) => {
                resolve = res
                reject = rej
            })
            // The caller's `Promise.all` handles the rejection; this keeps a
            // second rejected chunk of the same load from going unhandled.
            promise.catch(() => undefined)
            pendingChunks.set(chunkId, { promise, resolve, reject, requestId })
        }
        // Collected before the request goes out: a request that fails at once
        // still rejects these with its error.
        const loads = chunkIds.map((id) => pendingChunks.get(id)?.promise)
        if (toRequest.length > 0) {
            pendingRequests.set(requestId, {
                chunkIds: toRequest,
                timer: setTimeout(
                    () => failRequest(requestId, 'the app did not answer'),
                    getRequestTimeoutMs(),
                ),
            })
            try {
                const { postMessage: sendToApp } = options
                sendToApp({
                    type: MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
                    requestId,
                    runtimeVersion: options.runtimeVersion,
                    chunkIds: toRequest,
                })
            } catch (error) {
                failRequest(
                    requestId,
                    error instanceof Error ? error.message : String(error),
                )
            }
        }
        return Promise.all(loads).then(() => undefined)
    }

    const registry: SidebarChunkRegistry = {
        get runtimeVersion() {
            return options.runtimeVersion
        },
        configure(nextOptions) {
            options = nextOptions
        },
        registerSharedModules(nextModules) {
            for (const [id, value] of Object.entries(nextModules)) {
                sharedModules.set(id, value)
            }
        },
        setChunkGraph(graph) {
            chunkGraph = graph
        },
        define(chunkId, factory) {
            if (!factories.has(chunkId)) {
                factories.set(chunkId, factory)
            }
            const pending = pendingChunks.get(chunkId)
            if (pending) {
                pendingChunks.delete(chunkId)
                pending.resolve()
            }
        },
        require(fromChunkId, specifier) {
            if (!isRelativeSpecifier(specifier)) {
                if (!sharedModules.has(specifier)) {
                    throw new Error(
                        `Sidebar chunk "${fromChunkId}" requires "${specifier}", which the core stage does not share`,
                    )
                }
                return sharedModules.get(specifier)
            }
            return requireChunk(resolveChunkSpecifier(fromChunkId, specifier))
        },
        import(chunkId) {
            if (chunkGraph && !(chunkId in chunkGraph)) {
                return Promise.reject(
                    new Error(`Sidebar chunk "${chunkId}" is not in the build`),
                )
            }
            const missing = getStaticClosure(chunkId).filter(
                (id) => !factories.has(id),
            )
            const loaded =
                missing.length > 0 ? requestChunks(missing) : Promise.resolve()
            return loaded.then(() => requireChunk(chunkId))
        },
        runEntry(entryChunkId) {
            const missing = getStaticClosure(entryChunkId).filter(
                (id) => !factories.has(id),
            )
            if (missing.length > 0) {
                throw new Error(
                    `Sidebar entry "${entryChunkId}" is missing chunks: ${missing.join(', ')}`,
                )
            }
            return requireChunk(entryChunkId)
        },
        completeRequest(requestId) {
            settleRequest(requestId, (chunkId) =>
                factories.has(chunkId)
                    ? null
                    : new Error(
                          `The app did not inject sidebar chunk "${chunkId}"`,
                      ),
            )
        },
        failRequest,
        reset() {
            for (const requestId of Array.from(pendingRequests.keys())) {
                failRequest(requestId, 'the sidebar runtime was removed')
            }
            sharedModules = new Map()
            factories = new Map()
            modules = new Map()
            chunkGraph = null
            pendingChunks = new Map()
            pendingRequests = new Map()
            const global = globalThis as SidebarChunkRegistryGlobal
            if (global.__memexSidebarChunks === registry) {
                delete global.__memexSidebarChunks
            }
        },
    }
    return registry
}

/**
 * Installs a configured registry on `globalThis.__memexSidebarChunks`, replacing
 * any existing registry. The core stage configures the registry created by
 * its prelude through `configureSidebarChunkLoader`.
 */
export function installSidebarChunkLoader(
    options: SidebarChunkRegistryOptions,
): SidebarChunkRegistry {
    const global = globalThis as SidebarChunkRegistryGlobal
    global.__memexSidebarChunks?.reset()
    const registry = createSidebarChunkRegistry(options)
    global.__memexSidebarChunks = registry
    return registry
}

/**
 * Installs a registry that cannot ask the app for chunks yet, unless the page
 * has one. The core script's prelude calls it before any chunk registers; the
 * core then calls `configureSidebarChunkLoader`.
 */
export function ensureSidebarChunkRegistry(): SidebarChunkRegistry {
    const global = globalThis as SidebarChunkRegistryGlobal
    global.__memexSidebarChunks ??= createSidebarChunkRegistry({
        postMessage: () => {
            throw new Error('The sidebar chunk registry is not configured')
        },
    })
    return global.__memexSidebarChunks
}

/** Lets the registry the core script runs in ask the app for chunks. */
export function configureSidebarChunkLoader(
    options: SidebarChunkRegistryOptions,
): SidebarChunkRegistry {
    const registry = (globalThis as SidebarChunkRegistryGlobal)
        .__memexSidebarChunks
    if (!registry) {
        throw new Error('The sidebar chunk registry is not installed')
    }
    registry.configure(options)
    return registry
}
