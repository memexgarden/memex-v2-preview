import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { Logic } from '@app/common/features/core/logic/logic'
import type { SearchMediaIntentFilters } from '@app/common/features/search/types'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { SearchRewriteResult } from '../../open-router/types'
import type { TypeSafeQuestion } from '../../typesafe/services/types'

import type { JevBillingContext, JevSearchDeps } from './types'

type ChoiceQuestion = Extract<TypeSafeQuestion, { type: 'choice' }>
type ChoiceAnswer = {
    choice: string
    probabilities: Record<string, number>
}

const CONTENT_TYPES = [
    'youtube',
    'twitter',
    'tiktok',
    'reddit',
    'web',
    'image',
] as const

const CONTENT_TYPE_GUIDANCE: Record<(typeof CONTENT_TYPES)[number], string> = {
    youtube: 'YouTube content or a generic video',
    twitter: 'a tweet, an X post, a generic post, video, or image',
    tiktok: 'TikTok content, a generic post, or a generic video',
    reddit: 'Reddit content or a generic post',
    web: 'a website, webpage, or site',
    image: 'an image, photo, or picture',
}

const PLATFORM_CONTENT_TYPES = {
    unspecified: [],
    twitter: ['twitter'],
    youtube: ['youtube'],
    tiktok: ['tiktok'],
    reddit: ['reddit'],
    web: ['web'],
    post: ['twitter', 'reddit', 'tiktok'],
    mixed: [],
} as const

type Platform = keyof typeof PLATFORM_CONTENT_TYPES

const PLATFORM_CRITERIA: Record<Platform, string> = {
    unspecified:
        'No source platform named; generic article, blog, link, video, image, and photo do not count.',
    twitter: 'A tweet, X post, or Twitter/X content.',
    youtube: 'A YouTube video or YouTube content.',
    tiktok: 'A TikTok post or TikTok content.',
    reddit: 'A Reddit post or Reddit content.',
    web: 'A website, webpage, or site.',
    post: 'A generic post without a named platform.',
    mixed: 'Two or more distinct source platforms explicitly requested.',
}

/** Content types that can hold each media kind when no platform is named. */
const MEDIA_KIND_CONTENT_TYPES = {
    unspecified: [],
    video: ['youtube', 'twitter', 'tiktok'],
    image: ['image', 'twitter'],
} as const

type MediaKind = keyof typeof MEDIA_KIND_CONTENT_TYPES

const MEDIA_KIND_CRITERIA: Record<MediaKind, string> = {
    unspecified:
        'The user does not ask for a video or an image. The topic of the content does not count, and neither does a platform name alone.',
    video: 'The user says the saved item is or contains a video, clip, or footage.',
    image: 'The user says the saved item is or contains an image, photo, picture, or screenshot.',
}

export const SEARCH_JEV_CLASSIFICATION_VERSION = 'search-jev-classification-v5'
const JEV_CLASSIFICATION_TIMEOUT_MS = 3_000

export type JevSearchClassification = Pick<
    SearchRewriteResult,
    'queryIntent' | 'detectedContentTypes' | 'mediaIntent'
> & {
    probabilities: {
        queryIntent: Record<string, number>
        platform: Record<string, number>
        mediaKind: Record<string, number>
        contentTypes: Record<string, number>
    }
    model: string
    source?: 'openrouter' | 'typesafe'
}

type ContentType = (typeof CONTENT_TYPES)[number]

const CONTENT_TYPE_SET = new Set<string>(CONTENT_TYPES)

const isFiniteNumberRecord = (
    value: unknown,
): value is Record<string, number> => {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const entries = Object.entries(value)
    return (
        entries.length > 0 &&
        entries.every(
            ([, probability]) =>
                typeof probability === 'number' && Number.isFinite(probability),
        )
    )
}

export const parseJevSearchClassification = (
    value: unknown,
): JevSearchClassification | undefined => {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return undefined
    }
    const record = value as Record<string, unknown>
    const queryIntent = record.queryIntent
    if (
        queryIntent !== 'broad-information-gathering' &&
        queryIntent !== 'specific-content-question'
    ) {
        return undefined
    }
    if (
        !Array.isArray(record.detectedContentTypes) ||
        !record.detectedContentTypes.every(
            (entry): entry is (typeof CONTENT_TYPES)[number] =>
                typeof entry === 'string' && CONTENT_TYPE_SET.has(entry),
        )
    ) {
        return undefined
    }
    if (
        record.probabilities == null ||
        typeof record.probabilities !== 'object' ||
        Array.isArray(record.probabilities)
    ) {
        return undefined
    }
    const probabilities = record.probabilities as Record<string, unknown>
    if (
        !isFiniteNumberRecord(probabilities.queryIntent) ||
        !isFiniteNumberRecord(probabilities.platform) ||
        !isFiniteNumberRecord(probabilities.mediaKind) ||
        !isFiniteNumberRecord(probabilities.contentTypes)
    ) {
        return undefined
    }
    if (typeof record.model !== 'string' || record.model.trim().length === 0) {
        return undefined
    }
    if (
        record.source !== undefined &&
        record.source !== 'openrouter' &&
        record.source !== 'typesafe'
    ) {
        return undefined
    }

    const mediaIntent = parseMediaIntent(record.mediaIntent)
    if (mediaIntent === null) return undefined

    return {
        queryIntent,
        detectedContentTypes: [...record.detectedContentTypes],
        ...(mediaIntent ? { mediaIntent } : {}),
        probabilities: {
            queryIntent: { ...probabilities.queryIntent },
            platform: { ...probabilities.platform },
            mediaKind: { ...probabilities.mediaKind },
            contentTypes: { ...probabilities.contentTypes },
        },
        model: record.model,
        ...(record.source !== undefined ? { source: record.source } : {}),
    }
}

function choice(
    instructions: string,
    criteria: Record<string, string>,
): ChoiceQuestion {
    return { type: 'choice', instructions, criteria }
}

function answerForEffect(
    answers: Record<string, ChoiceAnswer>,
    key: string,
): Effect.Effect<ChoiceAnswer, Error> {
    const answer = answers[key]
    if (!answer) {
        return Effect.fail(
            new Error(`Jev omitted search classification ${key}`),
        )
    }
    return Effect.succeed(answer)
}

/**
 * Use the types that match both the platform and the media kind when they
 * overlap. If they do not overlap, use the platform's types. With no platform,
 * use the media kind's types.
 */
function combineContentTypes(
    platformContentTypes: readonly ContentType[],
    mediaKind: MediaKind,
): ContentType[] {
    const mediaContentTypes: readonly ContentType[] =
        MEDIA_KIND_CONTENT_TYPES[mediaKind]
    if (platformContentTypes.length === 0) return [...mediaContentTypes]
    if (mediaContentTypes.length === 0) return [...platformContentTypes]
    const narrowed = platformContentTypes.filter((contentType) =>
        mediaContentTypes.includes(contentType),
    )
    return narrowed.length > 0 ? narrowed : [...platformContentTypes]
}

/**
 * Tweets are the one type that may or may not hold the asked media kind. When
 * the query names another platform too, the media word belongs to that one.
 */
function resolveTwitterMediaIntent(
    platformContentTypes: readonly ContentType[],
    contentTypes: readonly ContentType[],
    mediaKind: MediaKind,
): SearchMediaIntentFilters | undefined {
    if (!contentTypes.includes('twitter')) return undefined
    if (platformContentTypes.some((contentType) => contentType !== 'twitter')) {
        return undefined
    }
    if (mediaKind === 'video') return { twitterHasVideo: true }
    if (mediaKind === 'image') return { twitterHasImage: true }
    return undefined
}

/** `undefined` when absent, `null` when malformed. */
function parseMediaIntent(
    value: unknown,
): SearchMediaIntentFilters | undefined | null {
    if (value === undefined) return undefined
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }
    const record = value as Record<string, unknown>
    const mediaIntent: SearchMediaIntentFilters = {}
    for (const key of ['twitterHasVideo', 'twitterHasImage'] as const) {
        if (record[key] === undefined) continue
        if (record[key] !== true) return null
        mediaIntent[key] = true
    }
    return mediaIntent
}

export class JevSearchQueryClassificationLogic extends Logic<
    JevSearchDeps,
    object
> {
    constructor(deps: JevSearchDeps) {
        super({ deps, initialState: {} })
    }

    classify(input: {
        query: string
        billingContext: JevBillingContext
        signal?: AbortSignal
    }): Promise<JevSearchClassification> {
        return runBoundaryEffect(this.classifyEffect(input), {
            signal: input.signal,
        })
    }

    classifyEffect(input: {
        query: string
        billingContext: JevBillingContext
        signal?: AbortSignal
    }): Effect.Effect<JevSearchClassification, unknown> {
        return Effect.gen({ self: this }, function* () {
            const { query, billingContext, signal } = input
            const supportsChat = yield* this.deps.services.openRouter
                .supportsChatEffect
                ? this.deps.services.openRouter.supportsChatEffect()
                : Effect.tryPromise({
                      try: () => this.deps.services.openRouter.supportsChat(),
                      catch: (error) => error,
                  })
            if (!supportsChat && !this.deps.services.typeSafe.hasApiKey()) {
                return yield* Effect.fail(
                    new Error(
                        'Search query classification requires a Jev API key',
                    ),
                )
            }
            // Independent questions go in separate calls so they run in parallel.
            const ask = (key: string, question: ChoiceQuestion) =>
                Effect.gen({ self: this }, function* () {
                    const evaluation = yield* Effect.tryPromise({
                        try: (effectSignal) =>
                            this.deps.evaluateJev(
                                {
                                    state: { query },
                                    questions: { [key]: question },
                                    signal: signal
                                        ? combineSignals(signal, effectSignal)
                                        : effectSignal,
                                    timeoutMs: JEV_CLASSIFICATION_TIMEOUT_MS,
                                },
                                billingContext,
                            ),
                        catch: (error) => error,
                    })
                    const answer = yield* answerForEffect(
                        evaluation.answers,
                        key,
                    )
                    return {
                        answer,
                        evaluation,
                    }
                })
            const [intentResult, platformResult, mediaKindResult] =
                yield* Effect.all(
                    [
                        ask(
                            'queryIntent',
                            choice(
                                'Classify the search request. Broad means gather, list, summarize, compare, or inventory a set of saved content. Specific means find a focused subset or answer a focused question.',
                                {
                                    'broad-information-gathering':
                                        'Broad information gathering',
                                    'specific-content-question':
                                        'Specific content question',
                                },
                            ),
                        ),
                        ask(
                            'platform',
                            choice(
                                'Which source platform does the user say the saved item they want to find comes from? Count recollections such as "I saved a tweet" as explicit. Choose exactly one best option; choose mixed only when the user explicitly requests multiple different platforms. Describing the topic of content is not a platform.',
                                PLATFORM_CRITERIA,
                            ),
                        ),
                        ask(
                            'mediaKind',
                            choice(
                                'Does the user say the saved item they want to find is or contains a video or an image? Choose unspecified unless the query explicitly asks for one.',
                                MEDIA_KIND_CRITERIA,
                            ),
                        ),
                    ],
                    { concurrency: 'unbounded' },
                )
            const intent = intentResult.answer
            if (
                intent.choice !== 'broad-information-gathering' &&
                intent.choice !== 'specific-content-question'
            ) {
                return yield* Effect.fail(
                    new Error('Jev returned an invalid search query intent'),
                )
            }
            const platform = platformResult.answer
            if (!Object.hasOwn(PLATFORM_CONTENT_TYPES, platform.choice)) {
                return yield* Effect.fail(
                    new Error('Jev returned an invalid search platform'),
                )
            }
            const mediaKind = mediaKindResult.answer
            if (!Object.hasOwn(MEDIA_KIND_CONTENT_TYPES, mediaKind.choice)) {
                return yield* Effect.fail(
                    new Error('Jev returned an invalid search media kind'),
                )
            }
            const selectedPlatform = platform.choice as Platform
            const selectedMediaKind = mediaKind.choice as MediaKind
            let platformContentTypes: readonly ContentType[] =
                PLATFORM_CONTENT_TYPES[selectedPlatform]
            const probabilities: JevSearchClassification['probabilities'] = {
                queryIntent: intent.probabilities,
                platform: platform.probabilities,
                mediaKind: mediaKind.probabilities,
                contentTypes: Object.fromEntries(
                    CONTENT_TYPES.map((contentType) => [
                        contentType,
                        Object.entries(platform.probabilities).reduce(
                            (total, [platformKey, platformProbability]) =>
                                total +
                                Object.entries(mediaKind.probabilities).reduce(
                                    (sum, [mediaKey, mediaProbability]) =>
                                        sum +
                                        (combineContentTypes(
                                            PLATFORM_CONTENT_TYPES[
                                                platformKey as Platform
                                            ] ?? [],
                                            mediaKey as MediaKind,
                                        ).includes(contentType)
                                            ? platformProbability *
                                              mediaProbability
                                            : 0),
                                    0,
                                ),
                            0,
                        ),
                    ]),
                ),
            }
            if (selectedPlatform === 'mixed') {
                const contentQuestions: Record<string, ChoiceQuestion> = {}
                for (const contentType of CONTENT_TYPES) {
                    contentQuestions[contentType] = choice(
                        `Does the original query explicitly include ${CONTENT_TYPE_GUIDANCE[contentType]} among the requested formats? Do not add formats merely related to the topic.`,
                        {
                            yes: 'Include this content type',
                            no: 'Do not include this content type',
                        },
                    )
                }
                const mixed = yield* Effect.tryPromise({
                    try: (effectSignal) =>
                        this.deps.evaluateJev(
                            {
                                state: { query },
                                questions: contentQuestions,
                                signal: signal
                                    ? combineSignals(signal, effectSignal)
                                    : effectSignal,
                                timeoutMs: JEV_CLASSIFICATION_TIMEOUT_MS,
                            },
                            billingContext,
                        ),
                    catch: (error) => error,
                })
                const selectedMixedTypes: ContentType[] = []
                const mixedContentTypeProbabilities: Record<string, number> = {}
                for (const contentType of CONTENT_TYPES) {
                    const contentTypeAnswer = yield* answerForEffect(
                        mixed.answers,
                        contentType,
                    )
                    if (contentTypeAnswer.choice === 'yes') {
                        selectedMixedTypes.push(contentType)
                    }
                    mixedContentTypeProbabilities[contentType] =
                        contentTypeAnswer.probabilities.yes
                }
                platformContentTypes = selectedMixedTypes
                probabilities.contentTypes = mixedContentTypeProbabilities
            }
            const detectedContentTypes = combineContentTypes(
                platformContentTypes,
                selectedMediaKind,
            )
            const mediaIntent = resolveTwitterMediaIntent(
                platformContentTypes,
                detectedContentTypes,
                selectedMediaKind,
            )
            const core = intentResult.evaluation
            return {
                queryIntent: intent.choice,
                detectedContentTypes: [...detectedContentTypes],
                ...(mediaIntent ? { mediaIntent } : {}),
                probabilities,
                model: core.model,
                ...('source' in core
                    ? { source: core.source as 'openrouter' | 'typesafe' }
                    : {}),
            }
        })
    }
}
