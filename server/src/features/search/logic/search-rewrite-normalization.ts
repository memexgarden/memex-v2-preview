import { normalizeNamedEntityQueryMentions } from '@app/common/features/named-entities/query'
import {
    isPersistedContentEntityType,
    PERSISTED_CONTENT_ENTITY_TYPES,
} from '@app/common/features/page-interactions/content-entity-types'
import type { ContentType } from '@app/common/features/page-interactions/types'
import type {
    SearchAnchorGroup,
    SearchPhraseGroup,
} from '@app/common/features/search/utils'
import type { Json } from '@app/common/storage/database.types'
import type { SearchRewriteResult } from '../../open-router/types'
import {
    parseJevSearchClassification,
    type JevSearchClassification,
} from './jev-search-query-classification-logic'

const PERSISTED_CONTENT_ENTITY_TYPES_BY_LOWERCASE = new Map(
    PERSISTED_CONTENT_ENTITY_TYPES.map((contentType) => [
        contentType.toLowerCase(),
        contentType,
    ]),
)

const toJson = (value: unknown): Json => value as Json

export const isSearchRewriteResult = (
    value: unknown,
): value is SearchRewriteResult =>
    value != null &&
    typeof value === 'object' &&
    typeof (value as { embeddingQuery?: unknown }).embeddingQuery ===
        'string' &&
    (value as { embeddingQuery: string }).embeddingQuery.trim().length > 0 &&
    Array.isArray(
        (value as { detectedContentTypes?: unknown }).detectedContentTypes,
    )

export const parseCachedSearchRewritePayload = (
    value: unknown,
): {
    rewriteResult: SearchRewriteResult
    jevClassification?: JevSearchClassification
} | null => {
    if (!isSearchRewriteResult(value)) {
        return null
    }
    const { jevClassification: rawJevClassification, ...rewriteResult } =
        value as SearchRewriteResult & { jevClassification?: unknown }
    const jevClassification = parseJevSearchClassification(rawJevClassification)

    return {
        rewriteResult,
        ...(jevClassification ? { jevClassification } : {}),
    }
}

export const serializeCachedSearchRewritePayload = (entry: {
    rewriteResult: SearchRewriteResult
    jevClassification?: JevSearchClassification
}): Json => {
    const jevClassification = parseJevSearchClassification(
        entry.jevClassification,
    )

    return toJson({
        ...entry.rewriteResult,
        ...(jevClassification ? { jevClassification } : {}),
    })
}

export const normalizeRewriteDetectedContentTypes = (
    detectedContentTypes: readonly unknown[] | undefined,
): ContentType[] => {
    if (!Array.isArray(detectedContentTypes)) {
        return []
    }

    const normalized: ContentType[] = []
    for (const value of detectedContentTypes) {
        if (typeof value !== 'string') {
            continue
        }

        const trimmedValue = value.trim()
        const contentType = isPersistedContentEntityType(trimmedValue)
            ? trimmedValue
            : PERSISTED_CONTENT_ENTITY_TYPES_BY_LOWERCASE.get(
                  trimmedValue.toLowerCase(),
              )
        if (!contentType || normalized.includes(contentType as ContentType)) {
            continue
        }

        normalized.push(contentType as ContentType)
    }

    return normalized
}

const normalizeRewriteTerms = (terms?: string[]): string[] | undefined => {
    const normalizedTerms = Array.from(
        new Set(
            (terms ?? [])
                .map((term) => term.trim())
                .filter((term) => term.length > 0),
        ),
    )

    return normalizedTerms.length > 0 ? normalizedTerms : undefined
}

const normalizeRewriteAnchorGroups = (
    anchorGroups?: SearchAnchorGroup[],
): SearchAnchorGroup[] | undefined => {
    const normalizedGroups = (anchorGroups ?? [])
        .map((anchorGroup) => ({
            key: anchorGroup.key.trim(),
            exactTerms: normalizeRewriteTerms(anchorGroup.exactTerms) ?? [],
            weight: anchorGroup.weight,
        }))
        .filter(
            (anchorGroup) =>
                anchorGroup.key.length > 0 && anchorGroup.exactTerms.length > 0,
        )

    return normalizedGroups.length > 0 ? normalizedGroups : undefined
}

const normalizeRewritePhraseGroups = (
    phraseGroups?: SearchPhraseGroup[],
): SearchPhraseGroup[] | undefined => {
    const normalizedGroups = (phraseGroups ?? [])
        .map((phraseGroup) => ({
            phrase: phraseGroup.phrase.trim(),
            weight: phraseGroup.weight,
        }))
        .filter((phraseGroup) => phraseGroup.phrase.length > 0)

    return normalizedGroups.length > 0 ? normalizedGroups : undefined
}

export const normalizeSearchRewriteResult = (
    rewriteResult: SearchRewriteResult,
): SearchRewriteResult => {
    const requiredTerms = normalizeRewriteTerms(rewriteResult.requiredTerms)
    const requiredPhrases = normalizeRewriteTerms(rewriteResult.requiredPhrases)
    const optionalTerms = normalizeRewriteTerms(rewriteResult.optionalTerms)
    const excludedTerms = normalizeRewriteTerms(rewriteResult.excludedTerms)
    const anchorGroups = normalizeRewriteAnchorGroups(
        rewriteResult.anchorGroups,
    )
    const phraseGroups = normalizeRewritePhraseGroups(
        rewriteResult.phraseGroups,
    )

    return {
        embeddingQuery: rewriteResult.embeddingQuery.trim(),
        namedEntityMentions: normalizeNamedEntityQueryMentions(
            rewriteResult.namedEntityMentions,
        ),
        dateFilter: rewriteResult.dateFilter,
        wordingUncertain: rewriteResult.wordingUncertain,
        detectedContentTypes: normalizeRewriteDetectedContentTypes(
            rewriteResult.detectedContentTypes,
        ) as SearchRewriteResult['detectedContentTypes'],
        ...(rewriteResult.queryIntent
            ? { queryIntent: rewriteResult.queryIntent }
            : {}),
        ...(rewriteResult.includeAllMatchingContent === true
            ? { includeAllMatchingContent: true }
            : {}),
        ...(rewriteResult.mediaIntent
            ? { mediaIntent: rewriteResult.mediaIntent }
            : {}),
        ...(requiredTerms ? { requiredTerms } : {}),
        ...(requiredPhrases ? { requiredPhrases } : {}),
        ...(optionalTerms ? { optionalTerms } : {}),
        ...(excludedTerms ? { excludedTerms } : {}),
        ...(rewriteResult.intentConfidence
            ? { intentConfidence: rewriteResult.intentConfidence }
            : {}),
        ...(anchorGroups ? { anchorGroups } : {}),
        ...(phraseGroups ? { phraseGroups } : {}),
    }
}
