import type {
    ShareViewInput,
    ViewAccessRole,
    ViewScopeV1,
} from '@app/common/features/views/types'
import type { FunctionHandlerDeps } from '~/functions/types'
import { viewRowToEntity, type ViewsStorage } from '../storage/views-storage'

export type ViewAccess = {
    view: ReturnType<typeof viewRowToEntity>
    executableScope: ViewScopeV1
    accessRole: ViewAccessRole
    sharedResourceId?: string
    accessMode?: ShareViewInput['accessMode']
}

type CacheFilter = { viewId?: string; userId?: string | null }
type CacheIdentity = { viewId: string; userId: string | null }
const cacheTtlMs = 30_000
const maxCacheEntries = 5_000

class ViewReadAccessCache {
    private readonly resolved = new Map<
        string,
        CacheIdentity & { access: ViewAccess; expiresAt: number }
    >()
    private readonly inFlight = new Map<
        string,
        CacheIdentity & { promise: Promise<ViewAccess> }
    >()

    async getOrLoad(
        identity: CacheIdentity,
        load: () => Promise<ViewAccess>,
    ): Promise<ViewAccess> {
        const key = JSON.stringify([identity.userId, identity.viewId])
        const cached = this.resolved.get(key)
        if (cached) {
            this.resolved.delete(key)
            if (cached.expiresAt > Date.now()) {
                this.resolved.set(key, cached)
                return cached.access
            }
        }

        const pending = this.inFlight.get(key)
        if (pending) return pending.promise

        const promise = load()
        this.inFlight.set(key, { ...identity, promise })
        try {
            const access = await promise
            // An invalidation during the load also detaches it from future reads.
            if (this.inFlight.get(key)?.promise === promise) {
                this.resolved.set(key, {
                    ...identity,
                    access,
                    expiresAt: Date.now() + cacheTtlMs,
                })
                if (this.resolved.size > maxCacheEntries) {
                    const oldest = this.resolved.keys().next()
                    if (!oldest.done) this.resolved.delete(oldest.value)
                }
            }
            return access
        } finally {
            if (this.inFlight.get(key)?.promise === promise) {
                this.inFlight.delete(key)
            }
        }
    }

    invalidate({ viewId, userId }: CacheFilter = {}): void {
        // PostgreSQL accepts alternate spellings of UUIDs in the original lookup.
        const canonicalId = (id?: string | null) =>
            id?.replace(/[{}-]/g, '').toLowerCase()
        const target = canonicalId(viewId)
        const targetUser = canonicalId(userId)
        for (const entries of [this.resolved, this.inFlight]) {
            for (const [key, entry] of entries) {
                if (
                    (target === undefined ||
                        target === canonicalId(entry.viewId)) &&
                    (userId === undefined ||
                        targetUser === canonicalId(entry.userId))
                ) {
                    entries.delete(key)
                }
            }
        }
    }
}

// The pg listener can call this singleton's invalidate(filter) from any bundle.
const cacheSymbol = Symbol.for('memex.viewReadAccessCache')
const processGlobal = globalThis as typeof globalThis & {
    [cacheSymbol]?: ViewReadAccessCache
}
const readAccessCache = (processGlobal[cacheSymbol] ??=
    new ViewReadAccessCache())

export function invalidateViewReadAccessCache(filter: CacheFilter): void {
    // oxlint-disable-next-line architecture/removed-names -- backend in-memory read-access cache eviction, not a frontend global plugin reload
    readAccessCache.invalidate(filter)
}

export function clearViewReadAccessCache(): void {
    // oxlint-disable-next-line architecture/removed-names -- backend in-memory read-access cache eviction, not a frontend global plugin reload
    readAccessCache.invalidate()
}

export function requireUserId(userId: string | null): string {
    if (!userId) {
        throw new Error('User not authenticated')
    }
    return userId
}

export function requireViewsStorage(
    views: ViewsStorage | undefined,
): ViewsStorage {
    if (!views) {
        throw new Error('Views storage is not configured')
    }
    return views
}

export class ViewReadAccessLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'views'>
            getInvalidationListener: () => { isHealthy: () => boolean }
        },
    ) {}

    async resolveViewAccessById(
        userId: string | null,
        viewId?: string,
    ): Promise<ViewAccess> {
        if (!viewId) {
            throw new Error('View identifier is required')
        }

        const view = await requireViewsStorage(
            this.deps.storage.views,
        ).getViewById(viewId)
        if (!view) {
            throw new Error('View not found')
        }

        if (userId && view.user_id === userId) {
            return {
                view: viewRowToEntity(view),
                executableScope: view.scope as ViewScopeV1,
                accessRole: 'owner',
            }
        }

        if (!userId) {
            const publicSharedResource = await requireViewsStorage(
                this.deps.storage.views,
            ).getPublicSharedResourceByViewId(view.id)
            if (publicSharedResource) {
                return {
                    view: viewRowToEntity(view),
                    executableScope: view.scope as ViewScopeV1,
                    accessRole: 'viewer',
                    sharedResourceId: publicSharedResource.id,
                    accessMode: publicSharedResource.access_mode,
                }
            }
        }

        const granteeUserId = requireUserId(userId)
        const grant = await requireViewsStorage(
            this.deps.storage.views,
        ).getActiveGrantForView({
            viewId: view.id,
            userId: granteeUserId,
        })
        if (!grant) {
            throw new Error('View access not granted')
        }

        return {
            view: viewRowToEntity(view),
            executableScope: view.scope as ViewScopeV1,
            accessRole: grant.role,
        }
    }

    async assertViewsAccessible(
        viewIds: string[],
        userId: string | null,
    ): Promise<void> {
        const uniqueViewIds = [...new Set(viewIds)].filter(Boolean)
        const listener = this.deps.getInvalidationListener()
        // Writes also use the resolver and need fresh access.
        const checks = uniqueViewIds.map((viewId) =>
            listener.isHealthy()
                ? readAccessCache.getOrLoad(
                      { viewId, userId: userId ?? null },
                      () => this.resolveViewAccessById(userId, viewId),
                  )
                : this.resolveViewAccessById(userId, viewId),
        )
        await Promise.all(checks).catch(async (error) => {
            // Surface the first failure in input order, as the sequential loop did.
            for (const check of checks) await check
            throw error
        })
    }
}
