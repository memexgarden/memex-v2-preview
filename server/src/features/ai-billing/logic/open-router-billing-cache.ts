export const DIRECT_OPEN_ROUTER_BILLING_CACHE_TTL_MS = 30_000
export const DIRECT_OPEN_ROUTER_BILLING_CACHE_MAX_ENTRIES = 500

type CachedEntry<T> = {
    value: T
    expiresAt: number
}

export class BoundedTtlMemoCache<T> {
    private readonly entries = new Map<string, CachedEntry<T>>()
    private readonly inFlight = new Map<string, Promise<T>>()

    constructor(
        private readonly options: {
            ttlMs?: number
            maxEntries?: number
            now?: () => number
        } = {},
    ) {}

    private get ttlMs(): number {
        return this.options.ttlMs ?? DIRECT_OPEN_ROUTER_BILLING_CACHE_TTL_MS
    }

    private get maxEntries(): number {
        return (
            this.options.maxEntries ??
            DIRECT_OPEN_ROUTER_BILLING_CACHE_MAX_ENTRIES
        )
    }

    private now(): number {
        return (this.options.now ?? Date.now)()
    }

    private setEntry(key: string, value: T): void {
        if (this.ttlMs <= 0 || this.maxEntries <= 0) {
            return
        }
        const currentNow = this.now()
        this.entries.delete(key)
        this.entries.set(key, {
            value,
            expiresAt: currentNow + this.ttlMs,
        })
        if (this.entries.size > this.maxEntries) {
            for (const [entryKey, entry] of this.entries) {
                if (entry.expiresAt <= currentNow) {
                    this.entries.delete(entryKey)
                }
            }
            while (this.entries.size > this.maxEntries) {
                const oldestKey = this.entries.keys().next().value
                if (oldestKey === undefined) {
                    break
                }
                this.entries.delete(oldestKey)
            }
        }
    }

    getOrLoad(key: string, load: () => Promise<T>): Promise<T> {
        const cached = this.entries.get(key)
        if (cached) {
            if (cached.expiresAt > this.now()) {
                this.entries.delete(key)
                this.entries.set(key, cached)
                return Promise.resolve(cached.value)
            }
            this.entries.delete(key)
        }

        const existingInFlight = this.inFlight.get(key)
        if (existingInFlight) {
            return existingInFlight
        }

        let settled = false
        let promise: Promise<T> | undefined
        promise = (async (): Promise<T> => {
            try {
                const value = await load()
                if (promise && this.inFlight.get(key) === promise) {
                    this.inFlight.delete(key)
                    this.setEntry(key, value)
                }
                return value
            } catch (error) {
                if (promise && this.inFlight.get(key) === promise) {
                    this.inFlight.delete(key)
                }
                throw error
            } finally {
                settled = true
            }
        })()
        if (!settled) {
            this.inFlight.set(key, promise)
        }
        return promise
    }

    invalidate(key: string): void {
        this.entries.delete(key)
        this.inFlight.delete(key)
    }
}

const registeredCaches = new Set<WeakRef<DirectOpenRouterBillingUserCache>>()

function pruneDeadCaches(): void {
    for (const ref of registeredCaches) {
        if (ref.deref() === undefined) {
            registeredCaches.delete(ref)
        }
    }
}

export class DirectOpenRouterBillingUserCache {
    readonly byokPlan: BoundedTtlMemoCache<boolean>

    constructor(options?: {
        ttlMs?: number
        maxEntries?: number
        now?: () => number
    }) {
        this.byokPlan = new BoundedTtlMemoCache<boolean>(options)
        pruneDeadCaches()
        registeredCaches.add(new WeakRef(this))
    }

    invalidateUser(userId: string): void {
        // oxlint-disable-next-line architecture/removed-names -- backend in-memory TTL cache entry eviction, not a frontend global plugin reload
        this.byokPlan.invalidate(userId)
    }
}

export function invalidateDirectOpenRouterBillingCacheForUser(
    userId: string,
): void {
    for (const ref of registeredCaches) {
        const cache = ref.deref()
        if (!cache) {
            registeredCaches.delete(ref)
            continue
        }
        cache.invalidateUser(userId)
    }
}
