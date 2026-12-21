import type {
    TypeSafeEvaluateOptions,
    TypeSafeEvaluation,
    TypeSafeQuestions,
    TypeSafeServiceInterface,
} from './types'
import {
    parseTypeSafeResponse,
    typeSafeRequestSchema,
} from './evaluation/types'
import { DEFAULT_TYPESAFE_MODEL } from '../types'

export { DEFAULT_TYPESAFE_MODEL } from '../types'

export interface TypeSafeServiceConfig {
    apiKey: string
    model?: string
    requestTimeoutMs?: number
    /** Includes the initial request. Set to 1 to disable retries. */
    maxAttempts?: number
    fetch?: typeof globalThis.fetch
    onRetry?: (error: TypeSafeApiError, attempt: number) => void
}

export class TypeSafeApiError extends Error {
    constructor(
        readonly status: number,
        readonly retryAfterMs?: number,
    ) {
        super(`TypeSafe evaluation failed (HTTP ${status})`)
        this.name = 'TypeSafeApiError'
    }
}

function positiveInteger(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
        throw new Error(`TypeSafe ${name} must be a positive integer`)
    }
    return value
}

function retryAfterMs(value: string | null): number | undefined {
    if (!value?.trim()) {
        return undefined
    }
    const seconds = Number(value)
    const delay = Number.isFinite(seconds)
        ? seconds * 1000
        : Date.parse(value) - Date.now()
    return Number.isFinite(delay) ? Math.max(0, delay) : undefined
}

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer)
            reject(signal.reason)
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        signal.addEventListener('abort', onAbort, { once: true })
    })
}

/** Thin transport for https://docs.typesafe.ai/api; callers own decision policy. */
export class TypeSafeService implements TypeSafeServiceInterface {
    private readonly fetch: typeof globalThis.fetch

    constructor(private readonly config: TypeSafeServiceConfig) {
        this.fetch = config.fetch ?? globalThis.fetch.bind(globalThis)
    }

    hasApiKey(): boolean {
        return this.config.apiKey.trim().length > 0
    }

    async evaluate<const Q extends TypeSafeQuestions>(
        options: TypeSafeEvaluateOptions<Q>,
    ): Promise<TypeSafeEvaluation<Q>> {
        if (!this.hasApiKey()) {
            throw new Error('Missing TYPESAFE_API_KEY')
        }
        options.signal?.throwIfAborted()
        const request = typeSafeRequestSchema.safeParse({
            state: options.state,
            model: options.model ?? this.config.model ?? DEFAULT_TYPESAFE_MODEL,
            questions: options.questions,
        })
        if (!request.success) {
            throw new Error('Invalid TypeSafe state, model, or questions')
        }
        const timeoutMs = positiveInteger(
            options.timeoutMs ?? this.config.requestTimeoutMs ?? 30_000,
            'timeoutMs',
        )
        const maxAttempts = positiveInteger(
            this.config.maxAttempts ?? 3,
            'maxAttempts',
        )
        // Serialize once and use the same snapshot for every retry and validation.
        const body = JSON.stringify(request.data)
        const controller = new AbortController()
        const onAbort = () => controller.abort(options.signal?.reason)
        options.signal?.addEventListener('abort', onAbort, { once: true })
        const deadline = Date.now() + timeoutMs
        const timer = setTimeout(
            () =>
                controller.abort(
                    new Error(
                        `TypeSafe evaluation timed out after ${timeoutMs}ms`,
                    ),
                ),
            timeoutMs,
        )
        try {
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                controller.signal.throwIfAborted()
                const response = await this.fetch(
                    'https://api.typesafe.ai/v1/systemone',
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${this.config.apiKey.trim()}`,
                            'Content-Type': 'application/json',
                        },
                        body,
                        signal: controller.signal,
                        redirect: 'error',
                    },
                )
                if (response.ok) {
                    const payload: unknown = await response.json()
                    controller.signal.throwIfAborted()
                    return parseTypeSafeResponse(
                        payload,
                        request.data.questions,
                    ) as TypeSafeEvaluation<Q>
                }
                const error = new TypeSafeApiError(
                    response.status,
                    retryAfterMs(response.headers.get('Retry-After')),
                )
                // Do not retain provider error bodies: they may echo input content.
                await response.body?.cancel()
                if (
                    ![429, 529].includes(error.status) ||
                    attempt === maxAttempts
                ) {
                    throw error
                }
                const backoff = Math.min(500 * 2 ** (attempt - 1), 5_000)
                const delay = Math.max(
                    error.retryAfterMs ?? 0,
                    backoff + Math.random() * 250,
                )
                if (delay >= deadline - Date.now()) {
                    throw error
                }
                this.config.onRetry?.(error, attempt)
                await waitForRetry(delay, controller.signal)
            }
            throw new Error('TypeSafe evaluation exhausted its attempts')
        } finally {
            clearTimeout(timer)
            options.signal?.removeEventListener('abort', onAbort)
        }
    }
}
