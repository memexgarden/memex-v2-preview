import { Effect } from 'effect'
import { z } from 'zod'
import {
    isConnectInstanceRequest,
    MEMEX_SERVICES_MARKUP,
    MEMEX_SERVICES_MIN_BALANCE_MICROS,
    MEMEX_SERVICES_OPENROUTER_PATHS,
    type ConnectSelfHostedInstanceInput,
    type MemexServicesAccount,
    type MemexServicesEmbeddingInput,
    type MemexServicesOpenRouterPath,
    type MemexServicesOpenRouterResponse,
} from '@app/common/features/memex-services/contracts'
import { USD_MICROS_PER_USD } from '@app/common/features/usage-pricing/types'
import type { FetchedSocialContent } from '@app/common/features/content-api/types'
import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type { ContentBillingWorkflow } from '../../../functions/types'
import type { EmbeddingResponse } from '../../open-router/services/embedding-request'
import { MemexServicesError } from '../errors'
import type { MemexServicesStorage } from '../storage/memex-services-storage'

// One request costs Memex money before it is charged, so its size has a limit.
// Indexing sends one text or image per request, a search a few short texts.
const MAX_TEXTS = 32
const MAX_TEXT_LENGTH = 40_000
const MAX_IMAGE_URL_LENGTH = 20 * 1024 * 1024
// A PDF page goes as one PNG, which sets the size of the largest chat request.
const MAX_OPENROUTER_BODY_LENGTH = 24 * 1024 * 1024
const text = z.string().min(1).max(MAX_TEXT_LENGTH)
const image = z.object({
    content: z
        .array(
            z.object({
                type: z.literal('image_url'),
                image_url: z.object({
                    url: z
                        .string()
                        .max(MAX_IMAGE_URL_LENGTH)
                        .regex(/^(?:data:image\/|https:\/\/)/),
                }),
            }),
        )
        .length(1),
})
const requestSchema = z.discriminatedUnion('service', [
    z.object({ service: z.literal('account') }),
    z.object({
        service: z.literal('embeddings'),
        input: z.union([
            text,
            z.array(text).min(1).max(MAX_TEXTS),
            z.array(image).length(1),
        ]),
    }),
    z.object({
        service: z.literal('content'),
        url: z.string().url().max(4096),
    }),
    z.object({
        service: z.literal('openrouter'),
        path: z.enum(MEMEX_SERVICES_OPENROUTER_PATHS),
        body: z
            .object({ model: z.string().min(1) })
            .passthrough()
            .refine(
                (body) =>
                    JSON.stringify(body).length <= MAX_OPENROUTER_BODY_LENGTH,
            ),
    }),
    z.object({ service: z.literal('disconnect') }),
])

type Dependencies = {
    selfHosted: boolean
    storage: {
        memexServices: Pick<
            MemexServicesStorage,
            'connect' | 'resolveUserId' | 'disconnect'
        >
    }
    contentBillingWorkflow: Pick<
        ContentBillingWorkflow,
        'chargeUsageBalance' | 'getTotalRemainingUsageBalanceMicros'
    >
    requestEmbeddings: (
        input: MemexServicesEmbeddingInput,
    ) => Effect.Effect<EmbeddingResponse, unknown>
    requestOpenRouter: (
        path: MemexServicesOpenRouterPath,
        body: Record<string, unknown>,
    ) => Effect.Effect<MemexServicesOpenRouterResponse, unknown>
    /** The content API's fetch, charged to the account at its fetch price. */
    fetchContent: (
        userId: string,
        url: string,
    ) => Effect.Effect<FetchedSocialContent, unknown>
}

/** Who asks: a connected instance by its token, or an account by the API key that the function wrapper resolved. */
export type MemexServicesCaller =
    | { kind: 'instance-token'; token: string | null }
    | { kind: 'api-key'; userId: string | null }

function sha256Hex(value: string): Effect.Effect<string, unknown> {
    return Effect.tryPromise({
        try: async () => {
            const digest = await crypto.subtle.digest(
                'SHA-256',
                new TextEncoder().encode(value),
            )
            return Array.from(new Uint8Array(digest), (byte) =>
                byte.toString(16).padStart(2, '0'),
            ).join('')
        },
        catch: (error) => error,
    })
}

/** The memex.garden side of Memex services. */
export class MemexServicesLogic {
    constructor(private readonly deps: Dependencies) {}

    private assertHosted(): Effect.Effect<void, Error> {
        if (this.deps.selfHosted) {
            return Effect.fail(
                Object.assign(
                    new Error('Only memex.garden offers Memex services'),
                    { httpStatus: 404 },
                ),
            )
        }
        return Effect.void
    }

    connect(
        userId: string,
        input: ConnectSelfHostedInstanceInput,
    ): Effect.Effect<MemexServicesAccount, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertHosted()
            if (!isConnectInstanceRequest(input)) {
                return yield* Effect.fail(
                    Object.assign(new Error('The connect link is invalid'), {
                        httpStatus: 400,
                    }),
                )
            }
            yield* Effect.uninterruptible(
                this.deps.storage.memexServices.connect({
                    userId,
                    instanceId: input.instanceId,
                    tokenDigest: input.tokenDigest,
                }),
            )
            return yield* this.getAccount(userId)
        })
    }

    execute(
        caller: MemexServicesCaller,
        payload: unknown,
    ): Effect.Effect<
        | MemexServicesAccount
        | EmbeddingResponse
        | FetchedSocialContent
        | MemexServicesOpenRouterResponse,
        unknown
    > {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertHosted()
            const tokenDigest =
                caller.kind === 'instance-token' && caller.token
                    ? yield* sha256Hex(caller.token)
                    : null
            const userId =
                caller.kind === 'api-key'
                    ? caller.userId
                    : tokenDigest
                      ? yield* this.deps.storage.memexServices.resolveUserId(
                            tokenDigest,
                        )
                      : null
            if (!userId) {
                return yield* Effect.fail(
                    new MemexServicesError('MEMEX_SERVICES_NOT_CONNECTED'),
                )
            }
            const request = requestSchema.safeParse(payload)
            if (!request.success) {
                return yield* Effect.fail(
                    Object.assign(
                        new Error('The Memex services request is invalid'),
                        { httpStatus: 400 },
                    ),
                )
            }
            switch (request.data.service) {
                case 'account':
                    return yield* this.getAccount(userId)
                case 'embeddings':
                    return yield* this.createEmbeddings(
                        userId,
                        request.data.input,
                    )
                case 'content':
                    return yield* this.fetchContent(userId, request.data.url)
                case 'openrouter':
                    return yield* this.requestOpenRouter(
                        userId,
                        request.data.path,
                        request.data.body,
                    )
                case 'disconnect': {
                    const account = yield* this.getAccount(userId)
                    // An API key stays valid: its account removes it on memex.garden.
                    if (tokenDigest) {
                        yield* Effect.uninterruptible(
                            this.deps.storage.memexServices.disconnect(
                                tokenDigest,
                            ),
                        )
                    }
                    return account
                }
            }
        })
    }

    private getAccount(
        userId: string,
    ): Effect.Effect<MemexServicesAccount, unknown> {
        return Effect.tryPromise({
            try: () =>
                this.deps.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(
                    userId,
                ),
            catch: (error) => error,
        }).pipe(Effect.map((balanceMicros) => ({ balanceMicros })))
    }

    private fetchContent(
        userId: string,
        url: string,
    ): Effect.Effect<FetchedSocialContent, unknown> {
        return this.deps
            .fetchContent(userId, url)
            .pipe(
                Effect.mapError((error) =>
                    error instanceof SaveInsufficientCreditsError
                        ? new MemexServicesError(
                              'MEMEX_SERVICES_INSUFFICIENT_CREDITS',
                          )
                        : error,
                ),
            )
    }

    private requireBalance(userId: string): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const { balanceMicros } = yield* this.getAccount(userId)
            if (balanceMicros < MEMEX_SERVICES_MIN_BALANCE_MICROS) {
                return yield* Effect.fail(
                    new MemexServicesError(
                        'MEMEX_SERVICES_INSUFFICIENT_CREDITS',
                    ),
                )
            }
        })
    }

    private charge(
        userId: string,
        costUsd: unknown,
        action: string,
    ): Effect.Effect<void, unknown> {
        if (typeof costUsd !== 'number' || !(costUsd >= 0)) {
            return Effect.fail(
                new Error(`OpenRouter returned no cost for ${action}`),
            )
        }
        return Effect.tryPromise({
            try: () =>
                this.deps.contentBillingWorkflow.chargeUsageBalance({
                    userId,
                    usageMicros: Math.max(
                        MEMEX_SERVICES_MIN_BALANCE_MICROS,
                        Math.ceil(
                            costUsd *
                                USD_MICROS_PER_USD *
                                MEMEX_SERVICES_MARKUP,
                        ),
                    ),
                    action,
                    allowPartial: true,
                }),
            catch: (error) => error,
        })
    }

    // Any model the instance names: the markup covers it, and an account
    // pays for the call that takes it below zero only up to its balance.
    private requestOpenRouter(
        userId: string,
        path: MemexServicesOpenRouterPath,
        body: Record<string, unknown>,
    ): Effect.Effect<MemexServicesOpenRouterResponse, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireBalance(userId)
            const response = yield* this.deps.requestOpenRouter(
                path,
                path === 'v1/chat/completions'
                    ? { ...body, stream: false, usage: { include: true } }
                    : body,
            )
            if (response.status >= 200 && response.status < 300) {
                const usage =
                    response.body && typeof response.body === 'object'
                        ? (response.body as { usage?: { cost?: unknown } })
                              .usage
                        : undefined
                yield* Effect.uninterruptible(
                    this.charge(userId, usage?.cost, 'self-hosted-ai'),
                )
            }
            return response
        })
    }

    private createEmbeddings(
        userId: string,
        input: MemexServicesEmbeddingInput,
    ): Effect.Effect<EmbeddingResponse, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireBalance(userId)
            const response = yield* this.deps.requestEmbeddings(input)
            yield* Effect.uninterruptible(
                this.charge(
                    userId,
                    response.usage?.cost,
                    'self-hosted-embeddings',
                ),
            )
            return response
        })
    }
}
