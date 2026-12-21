import type { FunctionHandlerDeps } from '../../../functions/types'
import type {
    HydratedPageEntry,
    SearchSessionSnapshotPayloadV2,
    SharedSearchExecution,
} from '.'

const MAX_SESSIONS_PER_USER = 4
const MAX_ENTRIES = 2_000
const IDLE_MS = 300_000
const ABSOLUTE_MS = 900_000

type SessionState =
    | { status: 'building'; promise: Promise<SearchSessionSnapshotPayloadV2> }
    | { status: 'ready'; payload: SearchSessionSnapshotPayloadV2 }

export type FilteredView = { ids: string[]; eligibleContentIds?: Set<string> }
export type MemorySearchSession = {
    id: string
    key: string
    userId: string
    createdAt: number
    expiresAt: number
    bytes: number
    state: SessionState
    pages: Map<string, HydratedPageEntry | Promise<HydratedPageEntry>>
    filteredViews: Map<string, FilteredView>
    blockBuilds: Map<number, Promise<void>>
    userQueryEventId?: string
}

// Count dynamic card fields (including snippets and media) without allocating
// a serialized copy of either a page or the much larger ranked list.
function valueBytes(value: unknown): number {
    if (typeof value === 'string') return 16 + value.length * 2
    if (Array.isArray(value))
        return (
            24 +
            value.reduce<number>((bytes, item) => bytes + valueBytes(item), 0)
        )
    if (value && typeof value === 'object') {
        return Object.entries(value).reduce(
            (bytes, [key, item]) =>
                bytes + 16 + key.length * 2 + valueBytes(item),
            32,
        )
    }
    return 8
}

// Ranked block data is fixed once published. Later pages can append blocks
// to the root, so size those separately without rescanning every candidate.
const blockSizes = new WeakMap<SearchSessionSnapshotPayloadV2, number>()
function payloadBytes(payload: SearchSessionSnapshotPayloadV2): number {
    let bytes = blockSizes.get(payload)
    if (bytes === undefined) {
        const { followingBlocks: _blocks, ...block } = payload
        bytes = valueBytes(block)
        blockSizes.set(payload, bytes)
    }
    for (const block of Object.values(payload.followingBlocks ?? {}))
        bytes += 48 + payloadBytes(block)
    return bytes
}

export class SearchSessionStore {
    private readonly byId = new Map<string, MemorySearchSession>()
    private readonly latestByUserKey = new Map<string, string>()
    private readonly byUser = new Map<string, Set<string>>()
    private readonly requests = new Map<
        string,
        {
            promise: Promise<SharedSearchExecution>
            controller: AbortController
            waiters: number
            settled: boolean
        }
    >()
    private readonly observedMarkers = new Map<string, string>()

    // Active searches hold a token so a notification during retrieval fences
    // publication even if the search has not allocated its session yet.
    private readonly writers = new Map<string, Set<object>>()
    // Each user's pending or running result-list build. A search for another
    // query cancels it, so the two do not compete for Qdrant and Postgres.
    private readonly listBuilds = new Map<
        string,
        { key: string; controller: AbortController }
    >()
    private bytes = 0
    private subscribed = false

    constructor(private readonly maxBytes: number) {
        const sweep = setInterval(() => {
            const now = Date.now()
            for (const session of this.byId.values()) {
                if (session.expiresAt <= now) this.delete(session)
            }
        }, 30_000)
        sweep.unref?.()
    }

    libraryMarker(userId: string) {
        // Zero is the initial value of the monotonic SQL counter. A cold
        // process may conservatively rebuild once if this user already saved content.
        return this.observedMarkers.get(userId) ?? '0'
    }

    observeLibraryMarker(userId: string, marker: string) {
        this.observedMarkers.delete(userId)
        this.observedMarkers.set(userId, marker)
        if (this.observedMarkers.size > MAX_ENTRIES)
            this.observedMarkers.delete(
                this.observedMarkers.keys().next().value!,
            )
    }

    beginWrite(userId: string, signal: AbortSignal) {
        const active = this.writers.get(userId) ?? new Set<object>()
        this.writers.set(userId, active)
        const token = {}
        active.add(token)
        return {
            valid: () =>
                !signal.aborted &&
                this.writers.get(userId) === active &&
                active.has(token),
            finish: () => {
                active.delete(token)
                if (!active.size && this.writers.get(userId) === active)
                    this.writers.delete(userId)
            },
        }
    }

    beginListBuild(userId: string, key: string) {
        this.listBuilds.get(userId)?.controller.abort()
        const build = { key, controller: new AbortController() }
        this.listBuilds.set(userId, build)
        return {
            signal: build.controller.signal,
            finish: () => {
                if (this.listBuilds.get(userId) === build)
                    this.listBuilds.delete(userId)
            },
        }
    }

    cancelOtherListBuild(userId: string, key: string) {
        const build = this.listBuilds.get(userId)
        if (!build || build.key === key) return
        build.controller.abort()
        this.listBuilds.delete(userId)
    }

    async coalesce(
        userId: string,
        hash: string,
        signal: AbortSignal,
        execute: (signal: AbortSignal) => Promise<SharedSearchExecution>,
    ) {
        signal.throwIfAborted()
        const key = userId + ':' + hash
        let flight = this.requests.get(key)
        if (!flight) {
            const controller = new AbortController()
            const promise = Promise.resolve().then(() =>
                execute(controller.signal),
            )
            const created = { controller, promise, waiters: 0, settled: false }
            const finish = () => {
                created.settled = true
                if (this.requests.get(key) === created)
                    this.requests.delete(key)
            }
            void promise.then(finish, finish)
            this.requests.set(key, created)
            flight = created
        }
        flight.waiters++
        let onAbort: (() => void) | undefined
        const aborted = new Promise<never>((_, reject) => {
            onAbort = () => reject(signal.reason)
            signal.addEventListener('abort', onAbort, { once: true })
        })
        try {
            return await Promise.race([flight.promise, aborted])
        } finally {
            if (onAbort) signal.removeEventListener('abort', onAbort)
            if (--flight.waiters === 0 && !flight.settled) {
                if (this.requests.get(key) === flight) this.requests.delete(key)
                flight.controller.abort(signal.reason)
            }
        }
    }

    isCurrent(entry: MemorySearchSession) {
        return (
            entry.expiresAt > Date.now() &&
            this.byId.get(entry.userId + ':' + entry.id) === entry
        )
    }

    setPage(
        entry: MemorySearchSession,
        key: string,
        page: HydratedPageEntry | Promise<HydratedPageEntry>,
    ) {
        entry.pages.delete(key)
        entry.pages.set(key, page)
        if (entry.pages.size > 2)
            entry.pages.delete(entry.pages.keys().next().value!)
        this.resize(entry)
        if (page instanceof Promise) {
            void page.then(
                (value) => {
                    if (entry.pages.get(key) !== page) return
                    entry.pages.set(key, value)
                    this.resize(entry)
                },
                () => {
                    if (entry.pages.get(key) !== page) return
                    entry.pages.delete(key)
                    this.resize(entry)
                },
            )
        }
    }

    get(userId: string, id: string, expectedKey: string) {
        const index = userId + ':' + id
        const entry = this.byId.get(index)
        if (!entry || entry.userId !== userId || entry.key !== expectedKey)
            return undefined
        const now = Date.now()
        if (entry.expiresAt <= now) {
            this.delete(entry)
            return undefined
        }
        entry.expiresAt = Math.min(now + IDLE_MS, entry.createdAt + ABSOLUTE_MS)
        this.byId.delete(index)
        this.byId.set(index, entry)
        const ids = this.byUser.get(userId)!
        ids.delete(id)
        ids.add(id)
        return entry
    }

    findLatest(userId: string, key: string) {
        const index = userId + ':' + key
        let id = this.latestByUserKey.get(index)
        while (id) {
            const entry = this.get(userId, id, key)
            if (entry) return entry
            id = this.latestByUserKey.get(index)
        }
        return undefined
    }

    put(
        userId: string,
        key: string,
        state: SessionState,
        id: string = crypto.randomUUID(),
    ) {
        const index = userId + ':' + id
        const previous = this.byId.get(index)
        if (previous) this.delete(previous)
        const now = Date.now()
        const entry: MemorySearchSession = {
            userId,
            key,
            id,
            state,
            bytes: 0,
            createdAt: now,
            expiresAt: now + IDLE_MS,
            pages: new Map(),
            blockBuilds: new Map(),
            filteredViews: new Map(),
        }
        const ids = this.byUser.get(userId) ?? new Set<string>()
        this.byUser.set(userId, ids)
        ids.add(id)
        this.byId.set(index, entry)
        this.latestByUserKey.set(userId + ':' + key, id)
        if (ids.size > MAX_SESSIONS_PER_USER)
            this.delete(
                this.byId.get(userId + ':' + ids.values().next().value)!,
            )
        this.resize(entry)
        return entry
    }

    resize(entry: MemorySearchSession) {
        if (this.byId.get(entry.userId + ':' + entry.id) !== entry) return
        let bytes =
            512 + (entry.id.length + entry.userId.length + entry.key.length) * 2
        if (entry.state.status === 'ready')
            bytes += payloadBytes(entry.state.payload)
        for (const [key, page] of entry.pages)
            bytes += key.length * 2 + valueBytes(page)
        for (const [key, view] of entry.filteredViews)
            bytes +=
                key.length * 2 +
                view.ids.length * 8 +
                (view.eligibleContentIds?.size ?? 0) * 48 +
                128
        this.bytes += bytes - entry.bytes
        entry.bytes = bytes
        while (this.byId.size > MAX_ENTRIES || this.bytes > this.maxBytes)
            this.delete(this.byId.values().next().value!)
    }

    delete(entry: MemorySearchSession) {
        const index = entry.userId + ':' + entry.id
        if (this.byId.get(index) !== entry) return
        this.byId.delete(index)
        entry.pages.clear()
        entry.filteredViews = new Map()
        this.bytes -= entry.bytes
        const ids = this.byUser.get(entry.userId)!
        ids.delete(entry.id)
        if (!ids.size) this.byUser.delete(entry.userId)
        const latestKey = entry.userId + ':' + entry.key
        if (this.latestByUserKey.get(latestKey) === entry.id) {
            this.latestByUserKey.delete(latestKey)
            let latest: MemorySearchSession | undefined
            for (const id of ids) {
                const other = this.byId.get(entry.userId + ':' + id)!
                if (
                    other.key === entry.key &&
                    (!latest || other.createdAt >= latest.createdAt)
                )
                    latest = other
            }
            if (latest) this.latestByUserKey.set(latestKey, latest.id)
        }
    }

    attachQueryEvent(userId: string, id: string, eventId: string) {
        const entry = this.byId.get(userId + ':' + id)
        if (entry) entry.userQueryEventId = eventId
    }

    invalidateFilteredViews(userId: string, contentId?: string) {
        // Shared views and visible tag metadata can depend on another user's
        // edits. A build in progress does not yet know its candidate IDs.
        this.writers.clear()
        this.requests.clear()
        for (const entry of this.byId.values()) {
            if (
                entry.state.status === 'building' ||
                entry.state.payload.rankingDependsOnTags
            ) {
                this.delete(entry)
                continue
            }
            const payload = entry.state.payload
            if (
                contentId &&
                entry.userId !== userId &&
                !entry.pages.size &&
                !Object.values(payload.resultContentIdsByResultId).includes(
                    contentId,
                ) &&
                !payload.followingBlocks
            )
                continue
            // Replacing the map also fences asynchronous eligibility loads.
            entry.filteredViews = new Map()
            entry.pages.clear()
            this.resize(entry)
        }
    }

    private invalidatePending(userId: string) {
        this.writers.delete(userId)
        for (const key of this.requests.keys())
            if (key.startsWith(userId + ':')) this.requests.delete(key)
    }

    invalidateUser(userId: string) {
        this.invalidatePending(userId)
        for (const id of this.byUser.get(userId) ?? [])
            this.delete(this.byId.get(userId + ':' + id)!)
    }

    clearAll() {
        this.observedMarkers.clear()
        this.requests.clear()
        this.writers.clear()
        this.byId.clear()
        this.byUser.clear()
        this.latestByUserKey.clear()
        this.bytes = 0
    }

    startInvalidation(
        deps: Pick<
            FunctionHandlerDeps,
            'searchRuntimeWorkflow' | 'searchWorkflow'
        >,
    ) {
        const listener = deps.searchWorkflow.getLibraryInvalidationListener()
        const { clearViewReadAccessCache, invalidateViewReadAccessCache } =
            deps.searchRuntimeWorkflow
        if (!this.subscribed) {
            listener.subscribe({
                onInvalidation: (event) => {
                    if (event.kind === 'library')
                        this.invalidateUser(event.userId)
                    else if (event.kind === 'tags')
                        this.invalidateFilteredViews(
                            event.userId,
                            event.contentId,
                        )
                    else
                        invalidateViewReadAccessCache({
                            viewId: event.viewId,
                            userId: event.userId,
                        })
                },
                onDisconnectFlush: () => {
                    this.clearAll()
                    clearViewReadAccessCache()
                },
            })
            this.subscribed = true
        } else {
            listener.ensureStarted()
        }
        return listener
    }
}
