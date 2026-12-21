import type { SearchRewriteResult } from '../../open-router/types'
import type { JevSearchClassification } from './jev-search-query-classification-logic'

export type EmbeddingKey = { userId: string; model: string; queryHash: string }
export type RewriteKey = { userId: string; cacheKey: string }
export type CachedRewrite = {
    rewriteResult: SearchRewriteResult
    jevClassification?: JevSearchClassification
    expiresAt: string
}

class LruCache<T> {
    private readonly entries = new Map<string, { value: T; deadline: number }>()
    private readonly pending = new Map<string, Promise<T | undefined>>()

    constructor(
        private readonly maxEntries: number,
        private readonly ttl: number,
        private readonly expiresAt?: (value: T) => number,
    ) {}

    get(key: string): T | undefined {
        const entry = this.entries.get(key)
        if (!entry) return undefined
        this.entries.delete(key)
        if (entry.deadline <= Date.now()) return undefined
        this.entries.set(key, entry)
        return entry.value
    }

    set(key: string, value: T): void {
        this.pending.delete(key)
        this.entries.delete(key)
        const now = Date.now()
        const deadline = Math.min(
            now + this.ttl,
            this.expiresAt?.(value) ?? Infinity,
        )
        if (!(deadline > now)) return
        this.entries.set(key, { value, deadline })
        if (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next()
            if (!oldest.done) this.entries.delete(oldest.value)
        }
    }

    getOrLoad(
        key: string,
        load: () => Promise<T | undefined>,
    ): Promise<T | undefined> {
        const hit = this.get(key)
        if (hit !== undefined) return Promise.resolve(hit)
        const pending = this.pending.get(key)
        if (pending) return pending

        // Publish the promise before invoking the loader, including loaders
        // which throw synchronously. An intervening set wins over an old load.
        const request = Promise.resolve()
            .then(load)
            .then((value) => {
                if (this.pending.get(key) !== request) return this.get(key)
                if (value === undefined) return undefined
                this.set(key, value)
                return this.get(key)
            })
            .finally(() => {
                if (this.pending.get(key) === request) this.pending.delete(key)
            })
        this.pending.set(key, request)
        return request
    }
}

const embeddingId = ({ userId, model, queryHash }: EmbeddingKey) =>
    JSON.stringify([userId, model, queryHash])
const rewriteId = ({ userId, cacheKey }: RewriteKey) =>
    JSON.stringify([userId, cacheKey])

export class SearchL1Cache {
    private readonly embeddings: LruCache<Float32Array>
    private readonly rewrites: LruCache<CachedRewrite>

    constructor(settings: {
        ttl: number
        embeddingMaxEntries: number
        rewriteMaxEntries: number
    }) {
        this.embeddings = new LruCache(
            settings.embeddingMaxEntries,
            settings.ttl,
        )
        this.rewrites = new LruCache(
            settings.rewriteMaxEntries,
            settings.ttl,
            (entry) => Date.parse(entry.expiresAt),
        )
    }

    getEmbedding(key: EmbeddingKey): number[] | undefined {
        const value = this.embeddings.get(embeddingId(key))
        return value && Array.from(value)
    }

    setEmbedding(key: EmbeddingKey, value: number[]): void {
        this.embeddings.set(embeddingId(key), Float32Array.from(value))
    }

    async getOrLoadEmbedding(
        key: EmbeddingKey,
        load: () => Promise<number[] | undefined>,
    ): Promise<number[] | undefined> {
        const value = await this.embeddings.getOrLoad(
            embeddingId(key),
            async () => {
                const loaded = await load()
                return loaded && Float32Array.from(loaded)
            },
        )
        return value && Array.from(value)
    }

    getRewrite(key: RewriteKey): CachedRewrite | null {
        const entry = this.rewrites.get(rewriteId(key))
        return entry ? structuredClone(entry) : null
    }

    setRewrite(key: RewriteKey, entry: CachedRewrite): void {
        this.rewrites.set(rewriteId(key), structuredClone(entry))
    }

    async getOrLoadRewrite(
        key: RewriteKey,
        load: () => Promise<CachedRewrite | null>,
    ): Promise<CachedRewrite | null> {
        const value = await this.rewrites.getOrLoad(
            rewriteId(key),
            async () => {
                const entry = await load()
                return entry ? structuredClone(entry) : undefined
            },
        )
        return value ? structuredClone(value) : null
    }
}
