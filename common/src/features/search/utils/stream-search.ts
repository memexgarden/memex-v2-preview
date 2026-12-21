import type { ContentType } from '@app/common/features/page-interactions/types'
import {
    parsePersistedContentEntityTypes,
    type PersistedContentEntityType,
} from '@app/common/features/content-entity-types/types'
import type {
    SearchContentInput,
    SearchContentMeta,
    SearchRetrievalDebug,
} from '../../cloud-functions/services/types'
import type {
    SearchAnchorEmbedding,
    SearchAnchorGroup,
    SearchIntentConfidence,
    SearchPhraseGroup,
    SearchQueryTextMatchMode,
} from '.'
import { buildLiteralSearchEvidence, getSearchResultPageSize } from '.'
import type { SearchDateBasis, SearchEntitiesFilters } from '../types'
import type { NamedEntityRetrievalPlan } from '@app/common/features/named-entities/types'
import { extractSiteDomainQuery, normalizeSiteDomain } from './site-domain'

export type SearchResultProjection = {
    includeFields?: string[]
    excludeFields?: string[]
}

export type SearchRemainingUsageBalance = {
    usageBalancePaygMicros: number
    usageBalanceSubscriptionMicros: number
    total: number
}

export type PreparedSearchRequest = {
    userId: string
    searchMode: 'lexical' | 'hybrid'
    offset: number
    limit: number
    projection: SearchResultProjection
    preparationTimings?: Pick<
        NonNullable<SearchRetrievalDebug['timings']>,
        | 'basePreparationMs'
        | 'rewritePreparationMs'
        | 'deterministicPlanningMs'
        | 'requestPreparationMs'
    >
    searchParams: {
        namedEntityRetrieval?: NamedEntityRetrievalPlan
        namedEntityResolution?: SearchRetrievalDebug['namedEntityResolution']
        compiledSearchPlan?: {
            lexicalQueryText: string
            lexicalQueryTextMatchMode: SearchQueryTextMatchMode
            semanticQueryText?: string
            plannerApplied: boolean
        }
        searchRewrite?: {
            status: NonNullable<SearchContentMeta['searchRewriteStatus']>
            warning?: SearchContentMeta['searchRewriteWarning']
            debug?: NonNullable<SearchRetrievalDebug['searchRewrite']>
        }
        queryEmbedding?: number[]
        queryText?: string
        enableExperimentalCoverageRanking?: boolean
        peopleSearchTerms: string[]
        queryTextMatchMode?: SearchQueryTextMatchMode
        strictIntentApplied?: boolean
        intentConfidence?: SearchIntentConfidence
        anchorGroups?: SearchAnchorGroup[]
        phraseGroups?: SearchPhraseGroup[]
        anchorEmbeddings?: SearchAnchorEmbedding[]
        semanticAnchorEmbeddingDebug?: NonNullable<
            SearchRetrievalDebug['semanticAnchorEmbeddings']
        >
        filters: SearchEntitiesFilters & {
            tagMatchStrategy: 'AND' | 'OR'
            contentTypes: ContentType[]
            dateBasis?: SearchDateBasis
            sortBy?: 'date-asc' | 'date-desc'
        }
        offset: number
        limit: number
        relevanceThreshold: number
        user_id: string
    }
}

export type PreparedSearchRequestBase = PreparedSearchRequest & {
    requiresServerSideSearchPrep: boolean
}

const normalizeProjectionFields = (fields?: string[]): string[] | undefined => {
    if (!fields || fields.length === 0) {
        return undefined
    }

    const normalized = fields
        .map((field) => (typeof field === 'string' ? field.trim() : ''))
        .filter((field) => field.length > 0)

    return normalized.length > 0 ? [...new Set(normalized)] : undefined
}

export const buildSearchResultProjection = (
    input: SearchContentInput,
): SearchResultProjection => {
    const excludeSet = new Set(
        normalizeProjectionFields(input.excludeFields) ?? [],
    )

    return {
        includeFields: normalizeProjectionFields(input.includeFields),
        excludeFields: Array.from(excludeSet),
    }
}

type SearchMetaInput = Pick<
    SearchContentMeta,
    'offset' | 'limit' | 'returnedCount' | 'remainingUsageBalance'
>

export function buildSearchMeta(
    params: Required<SearchMetaInput>,
): SearchContentMeta & { remainingUsageBalance: SearchRemainingUsageBalance }
export function buildSearchMeta(params: SearchMetaInput): SearchContentMeta
export function buildSearchMeta(params: SearchMetaInput): SearchContentMeta {
    return {
        offset: params.offset,
        limit: params.limit,
        returnedCount: params.returnedCount,
        rerankApplied: false,
        usageMicrosCharged: 0,
        ...(params.remainingUsageBalance !== undefined
            ? { remainingUsageBalance: params.remainingUsageBalance }
            : {}),
    }
}

export function normalizeSearchError(error: unknown): string {
    return error instanceof Error
        ? error.message
        : error && typeof error === 'object'
          ? typeof (error as { message?: unknown }).message === 'string'
              ? (error as { message: string }).message
              : typeof (error as { details?: unknown }).details === 'string'
                ? (error as { details: string }).details
                : typeof (error as { code?: unknown }).code === 'string'
                  ? `Error code: ${(error as { code: string }).code}`
                  : JSON.stringify(error)
          : String(error)
}

export function extractQueryAndTagNames(input: SearchContentInput): {
    queryText?: string
    tagNames: string[]
    siteDomains: string[]
} {
    const tagNames = new Set<string>()

    if (input.tagName != null) {
        const exactTagName = input.tagName.trim()
        if (exactTagName.length === 0) {
            throw new Error('tagName must not be empty')
        }
        tagNames.add(exactTagName)
    }

    if (input.tag) {
        input.tag
            .split(/[\s,]+/)
            .filter(Boolean)
            .forEach((tagName) => tagNames.add(tagName))
    }

    if (input.parseQueryOperators === false) {
        const literalQuery = input.query?.trim() ?? ''
        const siteDomains = [
            ...new Set((input.siteDomains ?? []).map(normalizeSiteDomain)),
        ]
        return {
            ...(literalQuery.length > 0 ? { queryText: literalQuery } : {}),
            tagNames: [...tagNames],
            siteDomains,
        }
    }

    const parsedSiteQuery = extractSiteDomainQuery(input.query?.trim() ?? '')
    // Selected domains and site: terms together form one OR list.
    const siteDomains = [
        ...new Set([
            ...(input.siteDomains ?? []).map(normalizeSiteDomain),
            ...parsedSiteQuery.siteDomains,
        ]),
    ]
    let cleanedQuery = parsedSiteQuery.query
    if (cleanedQuery.length === 0) {
        return {
            tagNames: [...tagNames],
            siteDomains,
        }
    }

    const tagRegex = /#([a-zA-Z0-9_-]+)/g
    let match: RegExpExecArray | null

    while ((match = tagRegex.exec(cleanedQuery)) !== null) {
        tagNames.add(match[1])
    }

    cleanedQuery = cleanedQuery
        .replace(tagRegex, '')
        .replace(/\s+/g, ' ')
        .trim()

    return {
        queryText: cleanedQuery.length > 0 ? cleanedQuery : undefined,
        tagNames: [...tagNames],
        siteDomains,
    }
}

function normalizePeopleSearchTerm(term: string): string {
    let normalized = term.trim().replace(/^@+/, '').toLowerCase()

    while (
        normalized.length > 0 &&
        !/[a-z0-9_]$/i.test(normalized[normalized.length - 1] ?? '')
    ) {
        normalized = normalized.slice(0, -1)
    }

    return normalized
}

export function extractPeopleSearchTerms(
    input: Pick<SearchContentInput, 'query' | 'parseQueryOperators'>,
): string[] {
    if (input.parseQueryOperators === false) {
        return []
    }
    const query = input.query?.trim()
    if (!query) {
        return []
    }

    const terms = new Set<string>()
    const handlePattern = /(^|[\s([{])@([a-zA-Z0-9][a-zA-Z0-9._-]*)/g
    let match: RegExpExecArray | null

    while ((match = handlePattern.exec(query)) !== null) {
        const term = normalizePeopleSearchTerm(match[2])
        if (term.length > 0) {
            terms.add(term)
        }
    }

    return [...terms]
}

function normalizeRequestedContentTypes(
    contentTypes?: readonly unknown[],
): PersistedContentEntityType[] {
    return parsePersistedContentEntityTypes({
        values: contentTypes,
        fieldName: 'contentTypes',
    })
}

/**
 * The request's time bounds. Free-text `dateFrom`/`dateTo` fill a missing
 * bound through `parseFreeTextDate`.
 */
export function resolveSearchRequestTimeRange(
    input: Pick<SearchContentInput, 'dateFrom' | 'dateTo' | 'timeRange'>,
    parseFreeTextDate: (value: string) => number | null,
): { start?: number; end?: number } {
    let normalizedDateFrom = input.timeRange?.start ?? null
    let normalizedDateTo = input.timeRange?.end ?? null
    if (input.dateFrom && normalizedDateFrom == null) {
        normalizedDateFrom = parseFreeTextDate(input.dateFrom)
    }
    if (input.dateTo && normalizedDateTo == null) {
        normalizedDateTo = parseFreeTextDate(input.dateTo)
    }

    return {
        start: normalizedDateFrom ?? undefined,
        end: normalizedDateTo ?? undefined,
    }
}

/**
 * Pass the resolved date bounds for `input` as `timeRange`.
 */
export function buildPreparedSearchRequestBase(
    input: SearchContentInput,
    params: {
        userId: string
        resolvedTagIds: string[]
        timeRange: { start?: number; end?: number }
    },
): PreparedSearchRequestBase {
    const { queryText, siteDomains } = extractQueryAndTagNames(input)
    const peopleSearchTerms = extractPeopleSearchTerms(input)

    const {
        tagMatchStrategy = 'AND',
        contentTypes,
        contentEntityIds,
        namedEntityIds,
        viewIds,
        scopeExpression,
        includeUserLibrary,
        sortBy,
        dateBasis,
        searchMode = 'hybrid',
        enableExperimentalCoverageRanking = false,
        offset = 0,
        limit = getSearchResultPageSize(input.query),
        relevanceThreshold = 0.5,
    } = input
    const normalizedContentTypes = normalizeRequestedContentTypes(contentTypes)

    const exactTagId = input.tagId?.trim()
    if (input.tagId != null && !exactTagId) {
        throw new Error('tagId must not be empty')
    }
    const tag_ids = Array.from(
        new Set([
            ...(input.tag_ids ?? []),
            ...(exactTagId ? [exactTagId] : []),
            ...params.resolvedTagIds,
        ]),
    )

    const queryTermCount = queryText?.split(/\s+/).filter(Boolean).length ?? 0
    const requiresServerSideSearchPrep = queryTermCount > 0
    const resolvedDateBasis: SearchDateBasis =
        dateBasis === 'published' ? 'published' : 'saved'
    const literalEvidence =
        queryText != null
            ? buildLiteralSearchEvidence(queryText)
            : {
                  anchorGroups: [],
                  phraseGroups: [],
              }

    return {
        userId: params.userId,
        searchMode,
        offset,
        limit,
        projection: buildSearchResultProjection(input),
        requiresServerSideSearchPrep,
        searchParams: {
            queryText,
            enableExperimentalCoverageRanking:
                enableExperimentalCoverageRanking === true,
            peopleSearchTerms,
            queryTextMatchMode: 'OR',
            ...(literalEvidence.anchorGroups.length > 0
                ? { anchorGroups: literalEvidence.anchorGroups }
                : {}),
            ...(literalEvidence.phraseGroups.length > 0
                ? { phraseGroups: literalEvidence.phraseGroups }
                : {}),
            filters: {
                tag_ids,
                tagMatchStrategy,
                siteDomains,
                contentTypes: normalizedContentTypes as ContentType[],
                contentEntityIds,
                namedEntityIds,
                viewIds,
                scopeExpression,
                includeUserLibrary,
                timeRange: {
                    start: params.timeRange.start,
                    end: params.timeRange.end,
                },
                dateBasis: resolvedDateBasis,
                sortBy,
            },
            offset,
            limit,
            relevanceThreshold,
            user_id: params.userId,
        },
    }
}
