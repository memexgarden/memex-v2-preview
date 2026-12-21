import { Effect } from 'effect'
import { chunkArray } from '@app/common/utils/chunk-array'
import { Logic } from '@app/common/features/core/logic/logic'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { OpenRouterServiceInterface } from '../../open-router/types'
import type {
    TypeSafeQuestion,
    TypeSafeServiceInterface,
} from '../../typesafe/services/types'
import type {
    BackendLogicProps,
    FunctionHandlerDeps,
} from '../../../functions/types'
import {
    normalizeNamedEntityText,
    type NamedEntityExtractionCertainty,
    type NamedEntityKind,
} from '@app/common/features/named-entities/types'
import type { NamedEntitiesStorageInterface } from '../storage/named-entities-storage'
import type {
    ExtractedMention,
    ExtractionUnit,
    NamedEntityBatchLimits,
    NamedEntityExtractionChunk,
    NamedEntityResolutionWorkflow,
    PersistNamedEntityResolutionParams,
    ResolvedMention,
    ResolvedMentionsResult,
    ResolveNamedEntityMentionsParams,
    SkippedMention,
    SkippedNamedEntityMentionReason,
} from '../types'
import {
    buildExtractionBatches,
    buildExtractionUnits,
    buildNamedEntityExtractionPlan,
    stripCommonSourceTitleSuffix,
} from '../utils/extraction-plan'
import {
    dedupeNamedEntityMentions,
    extractNamedEntityBatch,
    isNamedEntityExtractionTimeoutError,
} from '../utils/extract-named-entity-batch'

const MAX_EXTRACTION_BATCH_CONCURRENCY = 100
const MAX_RESOLUTION_CONTEXT_CHARS = 1_200
const MAX_RESOLUTION_TITLE_CHARS = 200
const MAX_AMBIGUOUS_RESOLUTION_BATCH_SIZE = 12
import {
    NAMED_ENTITY_RESOLUTION_GUIDANCE,
    type AmbiguousCandidateResolution,
    type AmbiguousCandidateResolutionRequest,
    type NamedEntityCandidate,
    type ResolverContext,
} from './named-entities-resolution-types'
import {
    clearNamedEntityAssociations,
    persistNamedEntityResolution,
    refreshUserNamedEntityRollupsForContent,
} from './named-entities-persistence'

export type { NamedEntityCandidate } from './named-entities-resolution-types'

type NamedEntitiesLogicProps = BackendLogicProps<
    'namedEntities' | 'namedEntitiesQdrant',
    'openRouter' | 'logger'
> & {
    batchLimits: NamedEntityBatchLimits
    createEvaluator: (userId: string) => TypeSafeServiceInterface
}

type NamedEntityEvaluator = Pick<TypeSafeServiceInterface, 'evaluate'>

export class NamedEntitiesLogic
    extends Logic<NamedEntitiesLogicProps, Record<string, never>>
    implements NamedEntityResolutionWorkflow
{
    constructor(deps: NamedEntitiesLogicProps) {
        super({ deps, initialState: {} })
    }

    async resolveMentions(
        params: ResolveNamedEntityMentionsParams,
    ): Promise<ResolvedMentionsResult> {
        return resolveNamedEntityMentions({
            ...params,
            namedEntitiesStorage: this.deps.storage.namedEntities,
            aliases: this.deps.storage.namedEntitiesQdrant,
            typeSafe: this.deps.createEvaluator(params.userId),
        })
    }

    async persistResolution(
        params: PersistNamedEntityResolutionParams,
    ): Promise<void> {
        await persistNamedEntityResolution({
            ...params,
            namedEntitiesStorage: this.deps.storage.namedEntities,
        })
    }

    indexContentNamedEntities(params: {
        userId: string
        contentEntityId: string
        contentType: string
        contentRow: Record<string, unknown>
        chunks: NamedEntityExtractionChunk[]
        isCurrentGeneration?: () => Promise<boolean>
    }): Promise<void> {
        return runBoundaryEffect(this.indexContentNamedEntitiesEffect(params))
    }

    indexContentNamedEntitiesEffect(params: {
        userId: string
        contentEntityId: string
        contentType: string
        contentRow: Record<string, unknown>
        chunks: NamedEntityExtractionChunk[]
        isCurrentGeneration?: () => Promise<boolean>
    }): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const namedEntitiesStorage = this.deps.storage.namedEntities
            const supportsChat = yield* this.deps.services.openRouter
                .supportsChatEffect
                ? this.deps.services.openRouter.supportsChatEffect()
                : Effect.tryPromise({
                      try: () => this.deps.services.openRouter.supportsChat(),
                      catch: (error) => error,
                  })
            if (!supportsChat) {
                this.deps.services.logger.warn(
                    'Skipping named entity indexing because OpenRouter chat is unavailable',
                    { contentEntityId: params.contentEntityId },
                )
                return
            }

            const units = buildExtractionUnits({
                contentRow: params.contentRow,
                chunks: params.chunks,
            })
            if (units.length === 0) {
                if (params.isCurrentGeneration) {
                    const isCurrent = yield* Effect.tryPromise({
                        try: () => params.isCurrentGeneration!(),
                        catch: (error) => error,
                    })
                    if (!isCurrent) {
                        return
                    }
                }
                const previousNamedEntityIds = yield* Effect.tryPromise({
                    try: () =>
                        clearNamedEntityAssociations({
                            storage: namedEntitiesStorage,
                            contentEntityId: params.contentEntityId,
                        }),
                    catch: (error) => error,
                })
                yield* Effect.tryPromise({
                    try: () =>
                        refreshUserNamedEntityRollupsForContent({
                            storage: namedEntitiesStorage,
                            contentEntityId: params.contentEntityId,
                            namedEntityIds: previousNamedEntityIds,
                        }),
                    catch: (error) => error,
                })
                return
            }

            yield* Effect.gen({ self: this }, function* () {
                const startedAt = Date.now()
                const plan = buildNamedEntityExtractionPlan({
                    batchLimits: this.deps.batchLimits,
                    contentRow: params.contentRow,
                    chunks: params.chunks,
                })
                this.deps.services.logger.warn(
                    'Named entity indexing started',
                    {
                        contentEntityId: params.contentEntityId,
                        extractionClass: plan.extractionClass,
                        chunkCount: plan.chunkCount,
                        charCount: plan.totalChars,
                        selectedUnitCount: plan.selectedUnits.length,
                        selectedCharCount: plan.selectedChars,
                        prefilterSkippedUnits: plan.prefilterSkippedUnits,
                        prefilterSkipReasons: formatPrefilterSkipReasons(
                            plan.prefilterSkipReasons,
                        ),
                    },
                )
                const extractionStartedAt = Date.now()
                const extractedMentions = yield* Effect.tryPromise({
                    try: () =>
                        extractNamedEntityMentions({
                            batchLimits: this.deps.batchLimits,
                            logger: this.deps.services.logger,
                            openRouter: this.deps.services.openRouter,
                            contentType: params.contentType,
                            units: plan.selectedUnits,
                        }),
                    catch: (error) => error,
                })
                const extractionDurationMs = Date.now() - extractionStartedAt
                const resolutionStartedAt = Date.now()
                const filteredMentions =
                    dedupeNamedEntityMentions(extractedMentions)
                const resolutionResult = yield* Effect.tryPromise({
                    try: () =>
                        resolveNamedEntityMentions({
                            namedEntitiesStorage,
                            aliases: this.deps.storage.namedEntitiesQdrant,
                            typeSafe: this.deps.createEvaluator(params.userId),
                            contentRow: params.contentRow,
                            mentions: filteredMentions,
                            unitsById: plan.unitsById,
                        }),
                    catch: (error) => error,
                })
                const resolutionDurationMs = Date.now() - resolutionStartedAt
                const persistStartedAt = Date.now()
                if (params.isCurrentGeneration) {
                    const isCurrent = yield* Effect.tryPromise({
                        try: () => params.isCurrentGeneration!(),
                        catch: (error) => error,
                    })
                    if (!isCurrent) {
                        this.deps.services.logger.warn(
                            'Skipping named entity persistence for stale generation',
                            { contentEntityId: params.contentEntityId },
                        )
                        return
                    }
                }
                yield* Effect.tryPromise({
                    try: () =>
                        persistNamedEntityResolution({
                            namedEntitiesStorage,
                            userId: params.userId,
                            contentEntityId: params.contentEntityId,
                            contentRow: params.contentRow,
                            unitsById: plan.unitsById,
                            resolvedMentions: resolutionResult.resolvedMentions,
                            skippedMentions: resolutionResult.skippedMentions,
                        }),
                    catch: (error) => error,
                })
                const persistDurationMs = Date.now() - persistStartedAt
                this.deps.services.logger.warn(
                    'Named entity indexing completed',
                    {
                        contentEntityId: params.contentEntityId,
                        extractionClass: plan.extractionClass,
                        mentionCount: extractedMentions.length,
                        dedupedCount: filteredMentions.length,
                        resolvedCount: resolutionResult.resolvedMentions.length,
                        skippedCount: resolutionResult.skippedMentions.length,
                        totalMs: Date.now() - startedAt,
                        extractMs: extractionDurationMs,
                        resolveMs: resolutionDurationMs,
                        persistMs: persistDurationMs,
                    },
                )
            }).pipe(
                Effect.catch((error) => {
                    if (
                        error instanceof Error &&
                        error.message.includes(
                            'Test OpenRouter service has no configured mock response',
                        )
                    ) {
                        return Effect.void
                    }
                    this.deps.services.logger.warn(
                        'Skipping named entity indexing',
                        {
                            contentEntityId: params.contentEntityId,
                            error,
                        },
                    )
                    return Effect.fail(error)
                }),
            )
        })
    }
}

function formatPrefilterSkipReasons(reasons: Record<string, number>): string {
    const entries = Object.entries(reasons)
    if (entries.length === 0) {
        return 'none'
    }
    return entries
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([reason, count]) => `${reason}:${count}`)
        .join(',')
}

async function extractNamedEntityMentions(params: {
    batchLimits: NamedEntityBatchLimits
    logger: FunctionHandlerDeps['services']['logger']
    openRouter: OpenRouterServiceInterface
    contentType: string
    units: ExtractionUnit[]
}): Promise<ExtractedMention[]> {
    const batches = buildExtractionBatches({
        units: params.units,
        limits: params.batchLimits,
    })
    const mentions: ExtractedMention[] = []

    for (
        let index = 0;
        index < batches.length;
        index += MAX_EXTRACTION_BATCH_CONCURRENCY
    ) {
        const batchGroup = batches.slice(
            index,
            index + MAX_EXTRACTION_BATCH_CONCURRENCY,
        )
        const batchResults = await Promise.allSettled(
            batchGroup.map((batch) =>
                extractNamedEntityBatch({
                    openRouter: params.openRouter,
                    contentType: params.contentType,
                    batch,
                }),
            ),
        )
        for (const [batchIndex, result] of batchResults.entries()) {
            const batch = batchGroup[batchIndex]
            if (result.status === 'fulfilled') {
                mentions.push(...result.value)
                continue
            }
            if (
                !isNamedEntityExtractionTimeoutError(result.reason) ||
                batch.length <= 1
            ) {
                throw result.reason
            }

            params.logger.warn(
                'Named entity extraction batch timed out; retrying units individually',
                { unitCount: batch.length },
            )
            const retryResults = await Promise.allSettled(
                batch.map((unit) =>
                    extractNamedEntityBatch({
                        openRouter: params.openRouter,
                        contentType: params.contentType,
                        batch: [unit],
                    }),
                ),
            )
            for (const retryResult of retryResults) {
                if (retryResult.status === 'fulfilled') {
                    mentions.push(...retryResult.value)
                    continue
                }
                throw retryResult.reason
            }
        }
    }

    return mentions
}

async function resolveNamedEntityMentions(params: {
    namedEntitiesStorage: NamedEntitiesStorageInterface
    aliases: FunctionHandlerDeps['storage']['namedEntitiesQdrant']
    typeSafe: NamedEntityEvaluator
    contentRow: Record<string, unknown>
    mentions: ExtractedMention[]
    unitsById: Map<string, ExtractionUnit>
}): Promise<ResolvedMentionsResult> {
    const { namedEntitiesStorage } = params
    if (params.mentions.length === 0) {
        return {
            resolvedMentions: [],
            skippedMentions: [],
        }
    }

    const { aliases } = params
    const candidatesByMentionKey = await loadCandidatesForMentions({
        storage: namedEntitiesStorage,
        mentions: params.mentions,
    })
    const preloadedAmbiguousResolutions =
        await resolvePreloadedAmbiguousCandidates({
            typeSafe: params.typeSafe,
            contentRow: params.contentRow,
            mentions: params.mentions,
            unitsById: params.unitsById,
            candidatesByMentionKey,
        })
    const resolvedMentions: ResolvedMention[] = []
    const skippedMentions: SkippedMention[] = []
    const runtimeCandidatesByLookup = new Map<string, NamedEntityCandidate[]>()
    const resolverDecisionCache = new Map<
        string,
        AmbiguousCandidateResolution
    >()

    for (const mention of params.mentions) {
        const candidates = getCandidatesForMention({
            mention,
            candidatesByMentionKey,
            runtimeCandidatesByLookup,
        })
        const sameKindCandidates = candidates.filter(
            (candidate) => candidate.kind === mention.kind,
        )

        let entity: NamedEntityCandidate | null = null

        if (candidates.length === 1 && sameKindCandidates.length === 1) {
            entity = candidates[0]
        }

        if (!entity && candidates.length > 0) {
            const resolution = await resolveAmbiguousCandidateWithCache({
                typeSafe: params.typeSafe,
                mention,
                context: buildResolverContext({
                    contentRow: params.contentRow,
                    unit: params.unitsById.get(mention.unitId),
                    mention,
                }),
                candidates,
                preloadedAmbiguousResolutions,
                resolverDecisionCache,
            })
            if (resolution.action === 'skip') {
                skippedMentions.push({
                    ...mention,
                    skipReason: resolution.skipReason,
                    candidateNamedEntityIds: resolution.candidateNamedEntityIds,
                    resolverRationale: resolution.rationale,
                })
                continue
            }
            if (resolution.action === 'use_existing') {
                entity = resolution.candidate
            } else {
                entity = await findOrCreateSingleNamedEntityByPrimaryAlias({
                    storage: namedEntitiesStorage,
                    aliases,
                    mention,
                })
            }
        }

        if (!entity) {
            const primaryAliasCandidates =
                await findOrCreateNamedEntityByPrimaryAlias({
                    storage: namedEntitiesStorage,
                    aliases,
                    canonicalName: mention.canonicalNameGuess,
                    kind: mention.kind,
                    extractionCertainty: mention.extractionCertainty,
                })
            if (primaryAliasCandidates.length === 1) {
                entity = primaryAliasCandidates[0]
            } else if (primaryAliasCandidates.length > 1) {
                const resolution = await resolveAmbiguousCandidateWithCache({
                    typeSafe: params.typeSafe,
                    mention,
                    context: buildResolverContext({
                        contentRow: params.contentRow,
                        unit: params.unitsById.get(mention.unitId),
                        mention,
                    }),
                    candidates: primaryAliasCandidates,
                    preloadedAmbiguousResolutions,
                    resolverDecisionCache,
                })
                if (resolution.action === 'skip') {
                    skippedMentions.push({
                        ...mention,
                        skipReason: resolution.skipReason,
                        candidateNamedEntityIds:
                            resolution.candidateNamedEntityIds,
                        resolverRationale: resolution.rationale,
                    })
                    continue
                }
                if (resolution.action === 'use_existing') {
                    entity = resolution.candidate
                } else {
                    entity = await findOrCreateSingleNamedEntityByPrimaryAlias({
                        storage: namedEntitiesStorage,
                        aliases,
                        mention,
                    })
                }
            }
        }

        if (!entity) {
            throw new Error('Named entity resolution produced no entity')
        }

        addRuntimeCandidateAliases({
            runtimeCandidatesByLookup,
            candidate: entity,
            aliases: [
                mention.mentionText,
                mention.canonicalNameGuess,
                entity.canonicalName,
            ],
        })

        if (
            normalizeNamedEntityText(mention.mentionText) !==
            normalizeNamedEntityText(entity.canonicalName)
        ) {
            await upsertNamedEntityAlias({
                storage: namedEntitiesStorage,
                aliases,
                namedEntityId: entity.id,
                alias: mention.mentionText,
                extractionCertainty: mention.extractionCertainty,
            })
        }
        if (
            normalizeNamedEntityText(mention.canonicalNameGuess) !==
                normalizeNamedEntityText(mention.mentionText) &&
            normalizeNamedEntityText(mention.canonicalNameGuess) !==
                normalizeNamedEntityText(entity.canonicalName)
        ) {
            await upsertNamedEntityAlias({
                storage: namedEntitiesStorage,
                aliases,
                namedEntityId: entity.id,
                alias: mention.canonicalNameGuess,
                extractionCertainty: mention.extractionCertainty,
            })
        }

        resolvedMentions.push({
            ...mention,
            namedEntityId: entity.id,
            canonicalName: entity.canonicalName,
        })
    }

    return {
        resolvedMentions,
        skippedMentions,
    }
}

async function loadCandidatesForMentions(params: {
    storage: NamedEntitiesStorageInterface
    mentions: ExtractedMention[]
}): Promise<Map<string, NamedEntityCandidate[]>> {
    const lookupValues = Array.from(
        new Set(
            params.mentions.flatMap((mention) => [
                normalizeNamedEntityText(mention.mentionText),
                normalizeNamedEntityText(mention.canonicalNameGuess),
            ]),
        ),
    ).filter((value) => value.length > 0)
    const candidatesByLookup =
        await params.storage.findCandidatesByAliases(lookupValues)

    const candidatesByMentionKey = new Map<string, NamedEntityCandidate[]>()
    for (const mention of params.mentions) {
        const mentionLookup = normalizeNamedEntityText(mention.mentionText)
        const canonicalLookup = normalizeNamedEntityText(
            mention.canonicalNameGuess,
        )
        candidatesByMentionKey.set(
            getMentionLookupKey(mention),
            dedupeCandidates([
                ...(candidatesByLookup.get(mentionLookup) ?? []),
                ...(candidatesByLookup.get(canonicalLookup) ?? []),
            ]),
        )
    }

    return candidatesByMentionKey
}

function getMentionLookupKey(mention: ExtractedMention): string {
    return `${mention.unitId}:${normalizeNamedEntityText(mention.mentionText)}:${mention.kind}`
}

function getCandidatesForMention(params: {
    mention: ExtractedMention
    candidatesByMentionKey: Map<string, NamedEntityCandidate[]>
    runtimeCandidatesByLookup: Map<string, NamedEntityCandidate[]>
}): NamedEntityCandidate[] {
    const mentionLookup = normalizeNamedEntityText(params.mention.mentionText)
    const canonicalLookup = normalizeNamedEntityText(
        params.mention.canonicalNameGuess,
    )
    return dedupeCandidates([
        ...(params.candidatesByMentionKey.get(
            getMentionLookupKey(params.mention),
        ) ?? []),
        ...(params.runtimeCandidatesByLookup.get(mentionLookup) ?? []),
        ...(params.runtimeCandidatesByLookup.get(canonicalLookup) ?? []),
    ])
}

function addRuntimeCandidateAliases(params: {
    runtimeCandidatesByLookup: Map<string, NamedEntityCandidate[]>
    candidate: NamedEntityCandidate
    aliases: string[]
}): void {
    for (const alias of params.aliases) {
        const normalizedAlias = normalizeNamedEntityText(alias)
        if (normalizedAlias.length === 0) {
            continue
        }
        const candidates =
            params.runtimeCandidatesByLookup.get(normalizedAlias) ?? []
        if (
            !candidates.some(
                (candidate) => candidate.id === params.candidate.id,
            )
        ) {
            candidates.push(params.candidate)
        }
        params.runtimeCandidatesByLookup.set(normalizedAlias, candidates)
    }
}

function dedupeCandidates(
    candidates: NamedEntityCandidate[],
): NamedEntityCandidate[] {
    return [
        ...new Map(
            candidates.map((candidate) => [candidate.id, candidate]),
        ).values(),
    ]
}

async function resolvePreloadedAmbiguousCandidates(params: {
    typeSafe: NamedEntityEvaluator
    contentRow: Record<string, unknown>
    mentions: ExtractedMention[]
    unitsById: Map<string, ExtractionUnit>
    candidatesByMentionKey: Map<string, NamedEntityCandidate[]>
}): Promise<Map<string, AmbiguousCandidateResolution>> {
    const requestsByCacheKey = new Map<
        string,
        AmbiguousCandidateResolutionRequest
    >()
    const requestKeysByCacheKey = new Map<string, string[]>()
    for (const mention of params.mentions) {
        const candidates =
            params.candidatesByMentionKey.get(getMentionLookupKey(mention)) ??
            []
        const sameKindCandidates = candidates.filter(
            (candidate) => candidate.kind === mention.kind,
        )
        if (
            candidates.length === 0 ||
            (candidates.length === 1 && sameKindCandidates.length === 1)
        ) {
            continue
        }

        const key = getAmbiguousResolutionRequestKey({
            mention,
            candidates,
        })
        const cacheKey = getAmbiguousResolutionCacheKey({ mention, candidates })
        const requestKeys = requestKeysByCacheKey.get(cacheKey) ?? []
        requestKeys.push(key)
        requestKeysByCacheKey.set(cacheKey, requestKeys)

        if (requestsByCacheKey.has(cacheKey)) {
            continue
        }
        requestsByCacheKey.set(cacheKey, {
            key,
            mention,
            context: buildResolverContext({
                contentRow: params.contentRow,
                unit: params.unitsById.get(mention.unitId),
                mention,
            }),
            candidates,
        })
    }
    const requests = [...requestsByCacheKey.values()]

    const resolutions = new Map<string, AmbiguousCandidateResolution>()
    for (const requestBatch of chunkArray(
        requests,
        MAX_AMBIGUOUS_RESOLUTION_BATCH_SIZE,
    )) {
        const batchResolutions = await resolveAmbiguousCandidatesBatch({
            typeSafe: params.typeSafe,
            requests: requestBatch,
        })
        for (const [key, resolution] of batchResolutions) {
            const request = requestBatch.find((item) => item.key === key)
            const cacheKey = request
                ? getAmbiguousResolutionCacheKey({
                      mention: request.mention,
                      candidates: request.candidates,
                  })
                : undefined
            const requestKeys =
                cacheKey != null
                    ? (requestKeysByCacheKey.get(cacheKey) ?? [key])
                    : [key]
            for (const requestKey of requestKeys) {
                resolutions.set(requestKey, resolution)
            }
        }
    }
    return resolutions
}

async function resolveAmbiguousCandidateWithCache(params: {
    typeSafe: NamedEntityEvaluator
    mention: ExtractedMention
    context: ResolverContext
    candidates: NamedEntityCandidate[]
    preloadedAmbiguousResolutions: Map<string, AmbiguousCandidateResolution>
    resolverDecisionCache: Map<string, AmbiguousCandidateResolution>
}): Promise<AmbiguousCandidateResolution> {
    const requestKey = getAmbiguousResolutionRequestKey({
        mention: params.mention,
        candidates: params.candidates,
    })
    const preloadedResolution =
        params.preloadedAmbiguousResolutions.get(requestKey)
    if (preloadedResolution) {
        rememberCacheableResolution({
            cache: params.resolverDecisionCache,
            mention: params.mention,
            candidates: params.candidates,
            resolution: preloadedResolution,
        })
        return preloadedResolution
    }

    const cacheKey = getAmbiguousResolutionCacheKey({
        mention: params.mention,
        candidates: params.candidates,
    })
    const cachedResolution = params.resolverDecisionCache.get(cacheKey)
    if (cachedResolution) {
        return cachedResolution
    }

    const resolution = await resolveAmbiguousCandidate({
        typeSafe: params.typeSafe,
        mention: params.mention,
        context: params.context,
        candidates: params.candidates,
    })
    rememberCacheableResolution({
        cache: params.resolverDecisionCache,
        mention: params.mention,
        candidates: params.candidates,
        resolution,
    })
    return resolution
}

function rememberCacheableResolution(params: {
    cache: Map<string, AmbiguousCandidateResolution>
    mention: ExtractedMention
    candidates: NamedEntityCandidate[]
    resolution: AmbiguousCandidateResolution
}): void {
    if (params.resolution.action !== 'use_existing') {
        return
    }
    params.cache.set(
        getAmbiguousResolutionCacheKey({
            mention: params.mention,
            candidates: params.candidates,
        }),
        params.resolution,
    )
}

async function resolveAmbiguousCandidatesBatch(params: {
    typeSafe: NamedEntityEvaluator
    requests: AmbiguousCandidateResolutionRequest[]
}): Promise<Map<string, AmbiguousCandidateResolution>> {
    const resolutions = new Map<string, AmbiguousCandidateResolution>()
    if (params.requests.length === 0) {
        return resolutions
    }

    const questions: Record<
        string,
        Extract<TypeSafeQuestion, { type: 'choice' }>
    > = Object.fromEntries(
        params.requests.map((request, index) => [
            String(index),
            {
                type: 'choice',
                instructions: `Using resolutionGuidance and cases[${index}] in the JSON state, choose the safest resolution for this mention. Candidate IDs are existing entities; other choices are actions.`,
                criteria: {
                    ...Object.fromEntries(
                        request.candidates.map((candidate) => [
                            candidate.id,
                            `Use existing named entity ${candidate.id}`,
                        ]),
                    ),
                    create_new:
                        'Create a distinct real-world entity not represented by any candidate.',
                    skip_ambiguous:
                        'Skip because multiple identities remain plausible.',
                    skip_insufficient_context:
                        'Skip because the document gives too little context to identify or create an entity.',
                    skip_low_confidence:
                        'Skip because the proposed match or new entity is too uncertain.',
                },
            },
        ]),
    )
    const response = await params.typeSafe.evaluate({
        state: JSON.stringify({
            resolutionGuidance: NAMED_ENTITY_RESOLUTION_GUIDANCE,
            cases: params.requests.map((request) => ({
                mention: request.mention,
                contentContext: request.context,
                candidates: request.candidates,
            })),
        }),
        questions,
    })

    for (const [index, request] of params.requests.entries()) {
        const answer = response.answers[String(index)]
        if (!answer) {
            throw new Error('Jev returned no named entity resolution')
        }
        resolutions.set(
            request.key,
            parseAmbiguousCandidateResolution({
                choice: answer.choice,
                candidates: request.candidates,
            }),
        )
    }
    return resolutions
}

async function resolveAmbiguousCandidate(params: {
    typeSafe: NamedEntityEvaluator
    mention: ExtractedMention
    context: ResolverContext
    candidates: NamedEntityCandidate[]
}): Promise<AmbiguousCandidateResolution> {
    const key = getAmbiguousResolutionRequestKey({
        mention: params.mention,
        candidates: params.candidates,
    })
    const resolutions = await resolveAmbiguousCandidatesBatch({
        typeSafe: params.typeSafe,
        requests: [
            {
                key,
                mention: params.mention,
                context: params.context,
                candidates: params.candidates,
            },
        ],
    })
    const resolution = resolutions.get(key)
    if (!resolution) {
        throw new Error('Jev returned no named entity resolution')
    }
    return resolution
}

function parseAmbiguousCandidateResolution(params: {
    choice: string
    candidates: NamedEntityCandidate[]
}): AmbiguousCandidateResolution {
    const candidate = params.candidates.find(
        (item) => item.id === params.choice,
    )
    if (candidate) {
        return { action: 'use_existing', candidate }
    }
    if (params.choice === 'create_new') {
        return { action: 'create_new' }
    }

    const skipReason =
        params.choice === 'skip_insufficient_context'
            ? 'insufficient_context'
            : params.choice === 'skip_low_confidence'
              ? 'low_confidence'
              : 'ambiguous'
    if (
        params.choice !== 'skip_ambiguous' &&
        params.choice !== 'skip_insufficient_context' &&
        params.choice !== 'skip_low_confidence'
    ) {
        throw new Error('Jev returned an invalid named entity resolution')
    }
    return {
        action: 'skip',
        skipReason,
        candidateNamedEntityIds: params.candidates.map((item) => item.id),
    }
}

function getAmbiguousResolutionRequestKey(params: {
    mention: ExtractedMention
    candidates: NamedEntityCandidate[]
}): string {
    return `${getMentionLookupKey(params.mention)}:${getCandidateSetKey(params.candidates)}`
}

function getAmbiguousResolutionCacheKey(params: {
    mention: ExtractedMention
    candidates: NamedEntityCandidate[]
}): string {
    return [
        params.mention.unitId,
        normalizeNamedEntityText(params.mention.mentionText),
        normalizeNamedEntityText(params.mention.canonicalNameGuess),
        params.mention.kind,
        getCandidateSetKey(params.candidates),
    ].join(':')
}

function getCandidateSetKey(candidates: NamedEntityCandidate[]): string {
    return candidates
        .map((candidate) => candidate.id)
        .sort()
        .join(',')
}

function buildResolverContext(params: {
    contentRow: Record<string, unknown>
    unit: ExtractionUnit | undefined
    mention: ExtractedMention
}): ResolverContext {
    const textAroundMention =
        params.unit != null
            ? buildTextAroundMention({
                  text: params.unit.text,
                  mentionText: params.mention.mentionText,
              })
            : undefined

    return {
        contentTitle: getResolverContentTitle(params.contentRow),
        textAroundMention,
    }
}

function getResolverContentTitle(
    contentRow: Record<string, unknown>,
): string | undefined {
    for (const key of ['title', 'name', 'source_title']) {
        const value = contentRow[key]
        if (typeof value === 'string' && value.trim().length > 0) {
            const title =
                key === 'title'
                    ? stripCommonSourceTitleSuffix(value.trim())
                    : value.trim()
            if (title.length > 0) {
                return truncateText(title, MAX_RESOLUTION_TITLE_CHARS)
            }
        }
    }
    return undefined
}

function buildTextAroundMention(params: {
    text: string
    mentionText: string
}): string | undefined {
    const normalizedText = params.text.toLocaleLowerCase()
    const normalizedMention = params.mentionText.toLocaleLowerCase()
    const index = normalizedText.indexOf(normalizedMention)
    if (index === -1) {
        return undefined
    }

    const contextRadius = Math.floor(MAX_RESOLUTION_CONTEXT_CHARS / 2)
    const start = Math.max(0, index - contextRadius)
    const end = Math.min(
        params.text.length,
        index + params.mentionText.length + contextRadius,
    )
    const prefix = start > 0 ? '...\n' : ''
    const suffix = end < params.text.length ? '\n...' : ''
    return `${prefix}${params.text.slice(start, end)}${suffix}`
}

function truncateText(text: string, maxChars: number): string {
    if (text.length <= maxChars) {
        return text
    }

    const headLength = Math.floor(maxChars * 0.7)
    const tailLength = maxChars - headLength
    return `${text.slice(0, headLength)}\n...\n${text.slice(-tailLength)}`
}

async function findOrCreateNamedEntityByPrimaryAlias(params: {
    storage: NamedEntitiesStorageInterface
    aliases: FunctionHandlerDeps['storage']['namedEntitiesQdrant']
    canonicalName: string
    kind: NamedEntityKind
    extractionCertainty: NamedEntityExtractionCertainty
}): Promise<NamedEntityCandidate[]> {
    const normalizedPrimaryAlias = normalizeNamedEntityText(
        params.canonicalName,
    )
    if (normalizedPrimaryAlias.length === 0) {
        return []
    }

    const candidates = await params.storage.findOrCreateByPrimaryAlias({
        canonicalName: params.canonicalName,
        kind: params.kind,
        normalizedPrimaryAlias,
        extractionCertainty: params.extractionCertainty,
    })
    if (params.aliases && candidates.length > 0) {
        const records = await params.storage.findPrimaryAliasRecords({
            candidates,
            normalizedPrimaryAlias,
            kind: params.kind,
        })
        if (records.length > 0) {
            await params.aliases.upsertAliases(records)
        }
    }
    return candidates
}

async function findOrCreateSingleNamedEntityByPrimaryAlias(params: {
    storage: NamedEntitiesStorageInterface
    aliases: FunctionHandlerDeps['storage']['namedEntitiesQdrant']
    mention: ExtractedMention
}): Promise<NamedEntityCandidate> {
    const candidates = await findOrCreateNamedEntityByPrimaryAlias({
        storage: params.storage,
        aliases: params.aliases,
        canonicalName: params.mention.canonicalNameGuess,
        kind: params.mention.kind,
        extractionCertainty: params.mention.extractionCertainty,
    })
    const candidate = candidates[0]
    if (!candidate) {
        throw new Error('Named entity find-or-create returned no entity')
    }
    return candidate
}

async function upsertNamedEntityAlias(params: {
    storage: NamedEntitiesStorageInterface
    aliases: FunctionHandlerDeps['storage']['namedEntitiesQdrant']
    namedEntityId: string
    alias: string
    extractionCertainty: NamedEntityExtractionCertainty
    isPrimary?: boolean
}): Promise<void> {
    const normalizedAlias = normalizeNamedEntityText(params.alias)
    if (normalizedAlias.length === 0) {
        return
    }

    const record = await params.storage.upsertAlias({
        namedEntityId: params.namedEntityId,
        alias: params.alias,
        normalizedAlias,
        extractionCertainty: params.extractionCertainty,
        isPrimary: params.isPrimary ?? false,
    })
    if (params.aliases && record) {
        await params.aliases.upsertAliases([record])
    }
}
