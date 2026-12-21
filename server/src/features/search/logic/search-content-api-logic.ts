import { Logic } from '@app/common/features/core/logic/logic'
import type {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { serializeCompactTagEntity } from '@app/common/features/page-interactions'
import { compileAnnotationWithReferences } from '@app/common/features/annotations'
import { addContentEntityUrls } from '~/utils/page-interactions'
import type {
    SearchContentLlmReadyOutput,
    SearchContentLightweightOutput,
    SearchContentResponseMode,
    SearchContentRawOutput,
    ReferencesByResultId,
    SearchIncludeNotesOption,
    SearchResultAnnotation,
    SearchResultEntity,
    SearchResultReferencedEntity,
} from '@app/common/features/cloud-functions/services/types'
import type { AvailablePlansOutput } from '@app/common/features/entitlements/types'
import { extractTextFromHtml } from '@app/common/utils/html-utils'
import { getPublicImageUrl } from '~/utils/image-url'
import type {
    FunctionHandlerDeps,
    SearchLogicDeps,
    SearchRequest,
} from '../../../functions/types'
import {
    normalizeSearchError,
    rerankSearchResultsWithLLM,
    runSearchFlow,
    type SearchContentInput,
} from '.'
import { buildLlmReadySearchOutput } from './build-llm-search-output'
import { buildLightweightSearchOutput } from '../functions/format-lightweight-search-output'
import { resolveEffectiveSearchUser } from './resolve-effective-search-user'
import { hydrateContentEntityBodies } from '../../../utils/hydrate-content-entity-bodies'

type SearchRemainingUsageBalance = {
    usageBalancePaygMicros: number
    usageBalanceSubscriptionMicros: number
    total: number
}

const ZERO_REMAINING_USAGE_BALANCE: SearchRemainingUsageBalance = {
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    total: 0,
}

export type SearchContentApiInput = SearchContentInput & {
    raw?: boolean
    responseMode?: SearchContentResponseMode
    enableRerank?: boolean
    rerankWindow?: number
    includeTags?: boolean
    includeNotes?: SearchIncludeNotesOption
    debugSearchRetrieval?: boolean
}

export type SearchContentApiOutput =
    | SearchContentRawOutput
    | SearchContentLlmReadyOutput
    | SearchContentLightweightOutput

type SearchResultProjection = {
    includeFields?: string[]
    excludeFields?: string[]
}

type SearchResultProjectionResolved = {
    includeSet?: Set<string>
    excludeSet: Set<string>
}

type ContentEntityRecord = Record<string, unknown>

function resolveResponseMode(
    payload: SearchContentApiInput,
): 'full' | 'compact' | 'lightweight' {
    if (payload.responseMode) return payload.responseMode
    return payload.raw === true ? 'full' : 'compact'
}

export { rerankSearchResultsWithLLM }

const SEARCH_RESULT_REQUIRED_FIELDS = ['id', 'type']
const SNIPPET_TEXT_CHAR_LIMIT = 600
const CONTENT_ENTITY_METADATA_EXCLUDED_FIELDS = new Set([
    'annotations',
    'created_at',
    'external_id',
    'id',
    'metadata',
    'reference_content_ids',
    'resolvedReferences',
    'searchChunkContext',
    'searchChunkMatches',
    'snippetText',
    'tag_ids',
    'type',
    'unsaved',
    'updated_at',
    'user_id',
])

const normalizeProjectionFields = (fields?: string[]): string[] | undefined => {
    if (!fields || fields.length === 0) {
        return undefined
    }
    const normalized = fields
        .map((field) => (typeof field === 'string' ? field.trim() : ''))
        .filter((field) => field.length > 0)

    return normalized.length > 0 ? [...new Set(normalized)] : undefined
}

const resolveSearchResultProjection = (
    projection?: SearchResultProjection,
): SearchResultProjectionResolved => {
    const includeFields = normalizeProjectionFields(projection?.includeFields)
    const includeSet = includeFields ? new Set(includeFields) : undefined

    const excludeSet = new Set<string>()
    const excludeFields = normalizeProjectionFields(projection?.excludeFields)
    for (const field of excludeFields ?? []) {
        excludeSet.add(field)
    }
    for (const field of SEARCH_RESULT_REQUIRED_FIELDS) {
        includeSet?.add(field)
        excludeSet.delete(field)
    }

    return { includeSet, excludeSet }
}

const shouldIncludeHtmlInProjection = (
    projection?: SearchResultProjection,
): boolean => {
    const includeFields = normalizeProjectionFields(projection?.includeFields)
    const excludeFields = normalizeProjectionFields(projection?.excludeFields)

    return (
        includeFields?.includes('html') === true &&
        excludeFields?.includes('html') !== true
    )
}

const getContentEntityValue = (entity: ContentEntity, key: string): unknown =>
    (entity as unknown as ContentEntityRecord)[key]

const setProjectedContentEntityValue = (
    entity: Partial<ContentEntity>,
    key: string,
    value: unknown,
): void => {
    ;(entity as unknown as ContentEntityRecord)[key] = value
}

const buildSearchSnippetText = (entity: ContentEntity): string => {
    const candidates: unknown[] = [
        (entity as ContentEntity & { full_text?: unknown }).full_text,
        (entity as ContentEntity & { description?: unknown }).description,
        (entity as ContentEntity & { text?: unknown }).text,
        (entity as ContentEntity & { title?: unknown }).title,
        (entity as ContentEntity & { media?: unknown }).media,
    ]

    let snippetSource = candidates
        .map((candidate) => {
            if (typeof candidate === 'string') {
                return candidate
            }
            if (candidate && typeof candidate === 'object') {
                try {
                    return JSON.stringify(candidate)
                } catch {
                    return ''
                }
            }
            return ''
        })
        .find((candidate) => candidate.trim().length > 0)

    if (
        !snippetSource &&
        typeof (entity as { html?: unknown }).html === 'string'
    ) {
        snippetSource = extractTextFromHtml((entity as { html: string }).html)
    }

    return (snippetSource ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SNIPPET_TEXT_CHAR_LIMIT)
}

const applySearchResultProjection = (
    entity: ContentEntity,
    projection?: SearchResultProjection,
): ContentEntity => {
    const { includeSet, excludeSet } = resolveSearchResultProjection(projection)
    const projected: Partial<ContentEntity> = {}

    const keysToCopy = includeSet ? [...includeSet] : Object.keys(entity)
    for (const key of keysToCopy) {
        if (excludeSet.has(key)) {
            continue
        }
        if (Object.prototype.hasOwnProperty.call(entity, key)) {
            setProjectedContentEntityValue(
                projected,
                key,
                getContentEntityValue(entity, key),
            )
        }
    }

    if (!excludeSet.has('snippetText')) {
        const snippetText = buildSearchSnippetText(entity)
        setProjectedContentEntityValue(projected, 'snippetText', snippetText)
    }

    return projected as ContentEntity
}

const indexContentEntitiesById = (
    entities: ContentEntity[],
): Map<string, ContentEntity> =>
    new Map(entities.map((entity) => [entity.id, entity]))

const compileInlineAnnotationText = (
    annotation: AnnotationEntity,
    resolvedReferences: ContentEntity[],
): string => {
    if (annotation.content && typeof annotation.content === 'object') {
        const compiled = compileAnnotationWithReferences({
            annotationContent: annotation.content,
            referenceIds: resolvedReferences.map((entity) => entity.id),
            contentEntitiesCache: Object.fromEntries(
                resolvedReferences.map((entity) => [entity.id, entity]),
            ),
        }).trim()

        if (compiled.length > 0) {
            return compiled
        }
    }

    return annotation.text
}

const normalizeContentEntityReferences = (
    references: Array<ContentEntityReference | ContentEntity['id']> | undefined,
): ContentEntityReference[] =>
    references?.map((reference) =>
        typeof reference === 'string' ? { id: reference } : reference,
    ) ?? []

const getNonReplyReferenceIds = (
    references: Array<ContentEntityReference | ContentEntity['id']> | undefined,
): ContentEntity['id'][] =>
    normalizeContentEntityReferences(references)
        .filter((reference) => reference.type !== 'reply')
        .map((reference) => reference.id)

const shouldIncludeNotesInResponse = (
    includeNotes: SearchIncludeNotesOption | undefined,
): boolean => {
    if (includeNotes === true) {
        return true
    }

    if (includeNotes == null || includeNotes === false) {
        return false
    }

    return includeNotes.personal === true || includeNotes.social === true
}

const getAttachedAnnotationEntities = (params: {
    ownerId: string
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
}): AnnotationEntity[] =>
    normalizeContentEntityReferences(
        params.referencesByResultId[params.ownerId]?.contentEntityIds,
    )
        .filter((reference) => reference.type !== 'reply')
        .map((reference) => params.entityById.get(reference.id))
        .filter(
            (entity): entity is AnnotationEntity =>
                entity?.type === 'annotation',
        )

const buildNestedRawReferences = (params: {
    ownerId: string
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
    remainingAnnotationDepth: number
}): SearchResultReferencedEntity[] => {
    const referenceIds = getContentEntityReferenceIds(
        params.referencesByResultId[params.ownerId]?.contentEntityIds,
    )

    return referenceIds
        .map((referenceId) => params.entityById.get(referenceId))
        .filter((entity): entity is ContentEntity => entity != null)
        .map((entity) => {
            const hydratedEntity = attachEntityMetadata(entity)
            if (
                entity.type !== 'annotation' ||
                params.remainingAnnotationDepth <= 0
            ) {
                return hydratedEntity
            }

            const nestedReferences = buildNestedRawReferences({
                ownerId: entity.id,
                referencesByResultId: params.referencesByResultId,
                entityById: params.entityById,
                remainingAnnotationDepth: params.remainingAnnotationDepth - 1,
            })

            return nestedReferences.length > 0
                ? {
                      ...hydratedEntity,
                      references: nestedReferences,
                  }
                : hydratedEntity
        })
}

/**
 * Search payloads carry no transcripts. The full response mode adds the
 * stored top-level and media transcripts of the page's results.
 */
async function attachStoredTranscripts<T extends ContentEntity>(params: {
    deps: FunctionHandlerDeps
    userId: string
    results: T[]
}): Promise<T[]> {
    if (params.results.length === 0) {
        return params.results
    }
    const storedEntities = await hydrateContentEntityBodies({
        contentBodies: params.deps.storage.contentBodies,
        entities:
            await params.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                params.results.map((result) => result.id),
                { user_id: params.userId },
            ),
        bodies: { transcripts: true },
    })
    const storedEntitiesById = new Map(
        storedEntities.map((entity) => [
            entity.id,
            entity as unknown as Record<string, unknown>,
        ]),
    )

    return params.results.map((result) => {
        const stored = storedEntitiesById.get(result.id)
        if (stored == null) {
            return result
        }
        const merged: Record<string, unknown> = {
            ...(result as unknown as Record<string, unknown>),
        }
        if (stored.transcript != null) {
            merged.transcript = stored.transcript
        }
        const storedMedia = Array.isArray(stored.media) ? stored.media : null
        const resultMedia = Array.isArray(merged.media) ? merged.media : null
        // The search payload keeps the stored media order and count.
        if (
            storedMedia != null &&
            resultMedia != null &&
            storedMedia.length === resultMedia.length
        ) {
            merged.media = resultMedia.map((entry: unknown, index) => {
                const storedEntry: unknown = storedMedia[index]
                if (
                    typeof entry !== 'object' ||
                    entry == null ||
                    typeof storedEntry !== 'object' ||
                    storedEntry == null ||
                    !('transcript' in storedEntry) ||
                    storedEntry.transcript == null
                ) {
                    return entry
                }
                return { ...entry, transcript: storedEntry.transcript }
            })
        }
        return merged as unknown as T
    })
}

function attachEntityMetadata<T extends ContentEntity>(
    entity: T,
): T & { metadata: Record<string, unknown> } {
    const metadata: Record<string, unknown> = {}

    for (const [key, value] of Object.entries(
        entity as unknown as ContentEntityRecord,
    )) {
        if (CONTENT_ENTITY_METADATA_EXCLUDED_FIELDS.has(key)) {
            continue
        }

        metadata[key] = value
    }

    return {
        ...entity,
        metadata,
    }
}

function emptyResponse(
    error?: string,
    errorCode?: 'INSUFFICIENT_CREDITS',
    remainingUsageBalance: SearchRemainingUsageBalance = {
        usageBalancePaygMicros: 0,
        usageBalanceSubscriptionMicros: 0,
        total: 0,
    },
    upgradeOptions?: AvailablePlansOutput,
): SearchContentApiOutput {
    return {
        results: [],
        extraEntities: [],
        referencesByResultId: {},
        referencedEntities: [],
        referencedTags: [],
        chunkContextsByResultId: {},
        chunkMatchContextsByResultId: {},
        meta: {
            offset: 0,
            limit: 0,
            returnedCount: 0,
            rerankApplied: false,
            usageMicrosCharged: 0,
            remainingUsageBalance,
        },
        ...(error ? { error } : {}),
        ...(errorCode
            ? { errorCode, ...(upgradeOptions ? { upgradeOptions } : {}) }
            : {}),
    }
}

export async function searchContentApi(
    payload: SearchContentApiInput,
    deps: FunctionHandlerDeps,
    options?: {
        isPublicSharedSearch?: boolean
    },
): Promise<SearchContentApiOutput> {
    const publicToken = payload.publicToken?.trim()
    if (publicToken) {
        const publicSharedSearchContext =
            await deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
                deps,
                publicToken,
            })

        if (publicSharedSearchContext.resourceType !== 'search_scope') {
            return emptyResponse(
                'Public token is not valid for shared search',
                undefined,
                ZERO_REMAINING_USAGE_BALANCE,
            )
        }

        const sharedSearchInput =
            deps.sharingAccessWorkflow.buildSharedSearchInput({
                definition: publicSharedSearchContext.searchDefinition,
                refinement: {
                    tag_ids: payload.tag_ids,
                    contentTypes: payload.contentTypes,
                    timeRange: payload.timeRange,
                    sortBy: payload.sortBy,
                    offset: payload.offset,
                    limit: payload.limit,
                    includeNotes: payload.includeNotes,
                },
            })

        return searchContentApi(
            {
                ...sharedSearchInput,
                raw: payload.raw,
                responseMode: payload.responseMode,
                searchMode: payload.searchMode,
                enableExperimentalCoverageRanking:
                    payload.enableExperimentalCoverageRanking,
                enableRerank: payload.enableRerank,
                rerankWindow: payload.rerankWindow,
                includeTags: payload.includeTags,
                includeNotes: sharedSearchInput.includeNotes,
                debugSearchRetrieval: payload.debugSearchRetrieval,
                relevanceThreshold: payload.relevanceThreshold,
            },
            {
                ...deps,
                userId: publicSharedSearchContext.ownerUserId,
            },
            { isPublicSharedSearch: true },
        )
    }

    const effectiveSearchUser = await resolveEffectiveSearchUser({
        deps,
        twitterBotDashboardTid: payload.twitterBotDashboardTid,
        demoSlug: payload.demoSlug,
    })
    const userId = effectiveSearchUser.effectiveUserId
    if (!userId) {
        return emptyResponse(
            'User not authenticated',
            undefined,
            ZERO_REMAINING_USAGE_BALANCE,
        )
    }
    const isTwitterBotPreview = effectiveSearchUser.isTwitterBotPreview
    const isDemoSearch =
        'isDemo' in effectiveSearchUser && effectiveSearchUser.isDemo === true

    const responseMode = resolveResponseMode(payload)
    const shouldIncludeNotes =
        responseMode !== 'lightweight' &&
        shouldIncludeNotesInResponse(payload.includeNotes)
    const payloadProjection = {
        includeFields: payload.includeFields,
        excludeFields: payload.excludeFields,
    }
    const effectiveDeps: FunctionHandlerDeps = {
        ...deps,
        userId,
    }
    if (payload.viewIds?.length) {
        await deps.searchRuntimeWorkflow.assertViewsAccessible(
            effectiveDeps,
            payload.viewIds,
        )
    }
    let rawSearchOutput: SearchContentRawOutput

    try {
        rawSearchOutput = await runSearchFlow(
            {
                query: payload.query,
                parseQueryOperators: payload.parseQueryOperators,
                searchSessionId: payload.searchSessionId,
                rewriteQuery: payload.rewriteQuery,
                forceFullQueryProcessing: payload.forceFullQueryProcessing,
                debugSearchRetrieval: payload.debugSearchRetrieval,
                includeChunkContext: payload.includeChunkContext,
                includeFields: payload.includeFields,
                excludeFields: payload.excludeFields,
                tagName: payload.tagName,
                tagId: payload.tagId,
                tag: payload.tag,
                tag_ids: payload.tag_ids,
                tagMatchStrategy: payload.tagMatchStrategy,
                dateFrom: payload.dateFrom,
                dateTo: payload.dateTo,
                timeRange: payload.timeRange,
                contentTypes: payload.contentTypes,
                contentEntityIds: payload.contentEntityIds,
                namedEntityIds: payload.namedEntityIds,
                viewIds: payload.viewIds,
                scopeExpression: payload.scopeExpression,
                includeUserLibrary: payload.includeUserLibrary,
                dateBasis: payload.dateBasis,
                sortBy: payload.sortBy,
                offset: payload.offset,
                limit: payload.limit,
                searchMode: payload.searchMode,
                enableRerank: payload.enableRerank,
                rerankWindow: payload.rerankWindow,
                includeNotes: payload.includeNotes,
                includeTags: payload.includeTags,
                relevanceThreshold: payload.relevanceThreshold,
                // API and agent callers request single pages. Only the
                // dashboard's streamed search keeps a ranked list for paging.
                persistSearchSession: false,
            },
            effectiveDeps,
            {
                userId,
                isDemoSearch,
                isTwitterBotPreview,
                isPublicSharedSearch: options?.isPublicSharedSearch,
            },
        )
    } catch (error) {
        return emptyResponse(
            normalizeSearchError(error),
            undefined,
            ZERO_REMAINING_USAGE_BALANCE,
        )
    }

    const pagedResults =
        responseMode === 'full'
            ? await attachStoredTranscripts({
                  deps,
                  userId,
                  results: rawSearchOutput.results,
              })
            : rawSearchOutput.results
    const extraEntities = rawSearchOutput.extraEntities
    const referencesByResultId = rawSearchOutput.referencesByResultId
    const referencedEntities = rawSearchOutput.referencedEntities
    const compactTagOwnerUserId =
        !options?.isPublicSharedSearch &&
        !isDemoSearch &&
        !isTwitterBotPreview &&
        deps.userId === userId &&
        (deps.authClaims === undefined
            ? true
            : typeof deps.authClaims?.sub === 'string' &&
              deps.authClaims.sub === userId)
            ? userId
            : undefined
    const referencedTags = rawSearchOutput.referencedTags.map(
        (tag) =>
            serializeCompactTagEntity(tag, compactTagOwnerUserId) as TagEntity,
    )
    const includeHtml =
        responseMode === 'compact' ||
        (responseMode === 'full' &&
            shouldIncludeHtmlInProjection(payloadProjection))
    const normalizedPagedResults =
        await deps.searchRuntimeWorkflow.normalizeWebContentEntitiesForResponse(
            pagedResults,
            { includeHtml },
        )
    const normalizedExtraEntities =
        await deps.searchRuntimeWorkflow.normalizeWebContentEntitiesForResponse(
            extraEntities,
            {
                includeHtml,
            },
        )
    const normalizedReferencedEntities =
        await deps.searchRuntimeWorkflow.normalizeWebContentEntitiesForResponse(
            referencedEntities,
            {
                includeHtml: false,
            },
        )
    const urlHydratedEntities = addContentEntityUrls(
        [
            ...normalizedPagedResults,
            ...normalizedExtraEntities,
            ...normalizedReferencedEntities,
        ],
        deps.services.runtimeConfig,
        {
            userId,
            getPublicImageUrl,
            getRelatedContentIds: (id: string) =>
                getContentEntityReferenceIds(
                    referencesByResultId[id]?.contentEntityIds,
                ),
        },
    )
    const urlHydratedResults = urlHydratedEntities.slice(
        0,
        normalizedPagedResults.length,
    )
    const urlHydratedExtraEntities = urlHydratedEntities.slice(
        normalizedPagedResults.length,
        normalizedPagedResults.length + normalizedExtraEntities.length,
    )
    const urlHydratedReferencedEntities = urlHydratedEntities.slice(
        normalizedPagedResults.length + normalizedExtraEntities.length,
    )

    const urlHydratedEntityMap = indexContentEntitiesById(urlHydratedEntities)
    const shapedResults = urlHydratedResults.map((result) => {
        const projectedResult = applySearchResultProjection(
            attachEntityMetadata(result),
            payloadProjection,
        ) as SearchResultEntity

        if (result.type === 'annotation') {
            const references = buildNestedRawReferences({
                ownerId: result.id,
                referencesByResultId,
                entityById: urlHydratedEntityMap,
                remainingAnnotationDepth: 1,
            })

            if (references.length > 0) {
                projectedResult.references = references
            }
        }

        if (result.type !== 'annotation') {
            const posts = getContentEntityReferenceIds(
                referencesByResultId[result.id]?.contentEntityIds,
            ).flatMap((id) => {
                const post = urlHydratedEntityMap.get(id)
                return post?.type === 'twitter' || post?.type === 'linkedin'
                    ? [attachEntityMetadata(post)]
                    : []
            })
            if (posts.length) projectedResult.references = posts
        }

        if (!shouldIncludeNotes) {
            return projectedResult
        }

        const annotations = getAttachedAnnotationEntities({
            ownerId: result.id,
            referencesByResultId,
            entityById: urlHydratedEntityMap,
        }).map((note): SearchResultAnnotation => {
            const resolvedReferences =
                getNonReplyReferenceIds(
                    referencesByResultId[note.id]?.contentEntityIds,
                )
                    .map((contentEntityId) =>
                        urlHydratedEntityMap.get(contentEntityId),
                    )
                    .filter(
                        (entity): entity is ContentEntity => entity != null,
                    ) ?? []
            const nestedReferences = buildNestedRawReferences({
                ownerId: note.id,
                referencesByResultId,
                entityById: urlHydratedEntityMap,
                remainingAnnotationDepth: 1,
            })
            const hydratedNote =
                (urlHydratedEntityMap.get(note.id) as
                    | AnnotationEntity
                    | undefined) ?? note

            return {
                ...attachEntityMetadata(hydratedNote),
                text: compileInlineAnnotationText(note, resolvedReferences),
                resolvedReferences:
                    resolvedReferences.map(attachEntityMetadata),
                ...(nestedReferences.length > 0
                    ? {
                          references: nestedReferences,
                      }
                    : {}),
            }
        })

        return {
            ...projectedResult,
            annotations,
        }
    })
    const shapedExtraEntities = urlHydratedExtraEntities.map((result) =>
        applySearchResultProjection(
            attachEntityMetadata(result),
            payloadProjection,
        ),
    )
    const searchChunkContextsByResultId =
        rawSearchOutput.chunkContextsByResultId
    const searchChunkMatchContextsByResultId =
        rawSearchOutput.chunkMatchContextsByResultId

    const response = {
        results: shapedResults.map((result) => ({
            ...result,
            searchChunkContext: searchChunkContextsByResultId[result.id],
            searchChunkMatches:
                result.searchChunkMatches ??
                searchChunkMatchContextsByResultId[result.id],
        })),
        extraEntities: shapedExtraEntities,
        referencesByResultId,
        referencedEntities:
            urlHydratedReferencedEntities.map(attachEntityMetadata),
        referencedTags,
        chunkContextsByResultId: searchChunkContextsByResultId,
        chunkMatchContextsByResultId: searchChunkMatchContextsByResultId,
    }

    const meta = rawSearchOutput.meta

    if (responseMode === 'full') {
        return {
            ...response,
            meta,
        }
    }

    if (responseMode === 'lightweight') {
        return buildLightweightSearchOutput({
            results: shapedResults,
            meta,
            runtimeConfig: deps.services.runtimeConfig,
        })
    }

    return buildLlmReadySearchOutput({
        deps,
        userId,
        results: urlHydratedResults,
        referencesByResultId,
        entityById: urlHydratedEntityMap,
        meta,
    })
}

type SearchContentApiDeps = SearchLogicDeps & { logResponseTiming: boolean }

export class SearchContentApiLogic extends Logic<SearchContentApiDeps, object> {
    constructor(deps: SearchContentApiDeps) {
        super({ deps, initialState: {} })
    }

    async execute(
        input: SearchContentApiInput,
        request: SearchRequest,
    ): Promise<SearchContentApiOutput> {
        const startedAt = Date.now()
        let error = true
        let results = 0
        try {
            const output = await searchContentApi(input, {
                ...request,
                ...this.deps,
            })
            error = Boolean(output.error)
            results = output.results.length
            return output
        } finally {
            if (this.deps.logResponseTiming) {
                this.deps.services.logger.warn('search.response', {
                    error,
                    results,
                    totalMs: Date.now() - startedAt,
                })
            }
        }
    }
}
