const DEFAULT_CONTENT_EMBEDDING_CONCURRENCY = 5
const LIMITER_SYMBOL = Symbol.for('memex.contentEmbeddingConcurrencyLimiter')

type GlobalWithLimiter = typeof globalThis & {
    [LIMITER_SYMBOL]?: {
        maxConcurrency: number
        limiter: ContentEmbeddingConcurrencyLimiter
    }
}

export type ContentEmbeddingConcurrency = number | { invalidValue: string }

export function parseContentEmbeddingConcurrency(
    value: string,
): ContentEmbeddingConcurrency {
    const raw = value.trim()
    if (!raw) {
        return DEFAULT_CONTENT_EMBEDDING_CONCURRENCY
    }
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        // Keep the error at the start of embedding work.
        return { invalidValue: raw }
    }
    return parsed
}

export function getContentEmbeddingConcurrency(
    config: ContentEmbeddingConcurrency,
): number {
    if (typeof config !== 'number') {
        throw new Error(
            `CONTENT_EMBEDDING_CONCURRENCY must be a positive integer, got "${config.invalidValue}"`,
        )
    }
    return config
}

/**
 * Process-wide FIFO semaphore bounding concurrent embedding work across all
 * indexing calls and startup resume in this process.
 */
export class ContentEmbeddingConcurrencyLimiter {
    private activeCount = 0
    private readonly queue: Array<() => void> = []

    constructor(public readonly maxConcurrency: number) {
        if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1) {
            throw new Error(
                'ContentEmbeddingConcurrencyLimiter maxConcurrency must be a positive integer',
            )
        }
    }

    async run<T>(operation: () => Promise<T>): Promise<T> {
        if (this.activeCount >= this.maxConcurrency) {
            await new Promise<void>((resolve) => this.queue.push(resolve))
        } else {
            this.activeCount += 1
        }
        try {
            return await operation()
        } finally {
            const next = this.queue.shift()
            if (next) {
                next()
            } else {
                this.activeCount -= 1
            }
        }
    }
}

export function getContentEmbeddingConcurrencyLimiter(
    config: ContentEmbeddingConcurrency,
): ContentEmbeddingConcurrencyLimiter {
    const maxConcurrency = getContentEmbeddingConcurrency(config)
    const holder = globalThis as GlobalWithLimiter
    const existing = holder[LIMITER_SYMBOL]
    if (existing && existing.maxConcurrency === maxConcurrency) {
        return existing.limiter
    }
    const limiter = new ContentEmbeddingConcurrencyLimiter(maxConcurrency)
    holder[LIMITER_SYMBOL] = { maxConcurrency, limiter }
    return limiter
}
