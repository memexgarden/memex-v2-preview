export type NamedEntityKind =
    | 'person'
    | 'organization'
    | 'location'
    | 'product'
    | 'event'
    | 'work'
    | 'other'

export type NamedEntityFeedbackType =
    | 'wrong_entity'
    | 'not_present'
    | 'wrong_kind'
    | 'duplicate_entity'
    | 'other'

export type NamedEntityExtractionCertainty = 'likely' | 'uncertain' | 'unlikely'

export type NamedEntityQueryRole = 'subject' | 'reference' | 'excluded'

export type NamedEntityQueryMention = {
    key: string
    text: string
    canonicalNameHint?: string
    kind?: NamedEntityKind
    certainty: 'likely' | 'uncertain'
    role: NamedEntityQueryRole
    anchorKeys?: string[]
}

export type NamedEntity = {
    id: string
    canonicalName: string
    normalizedName: string
    kind: NamedEntityKind
    description?: string
    disambiguationHint?: string
}

export type NamedEntityAssociation = {
    namedEntity: NamedEntity
    extractionCertainty: NamedEntityExtractionCertainty
    evidenceCount: number
}

export type NamedEntityFilterOption = NamedEntity & {
    associationCount: number
}

export type NamedEntityFilterCursor = {
    associationCount: number
    namedEntityId: string
}

export type NamedEntityFilterOptionsPage = {
    options: NamedEntityFilterOption[]
    hasMore: boolean
    nextCursor?: NamedEntityFilterCursor
}

export type SearchNamedEntityFilterOptionsInput = {
    query?: string
    limit?: number
    cursor?: NamedEntityFilterCursor
}

export type SearchNamedEntityFilterOptionsOutput = NamedEntityFilterOptionsPage

export function normalizeNamedEntityText(value: string): string {
    return value
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/[’]/g, "'")
        .replace(/[^\p{L}\p{N}'&.@#]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

export function isNamedEntityExtractionCertainty(
    value: string,
): value is NamedEntityExtractionCertainty {
    return value === 'likely' || value === 'uncertain' || value === 'unlikely'
}

export function getNamedEntityExtractionCertaintyRank(
    certainty: NamedEntityExtractionCertainty,
): number {
    switch (certainty) {
        case 'likely':
            return 3
        case 'uncertain':
            return 2
        case 'unlikely':
            return 1
    }
}

export type { NamedEntityRetrievalPlan } from './query'

export type NamedEntitySearchEvidence = {
    namedEntityId: string
    mentionKey: string
    role: NamedEntityQueryRole
    sourceContentEntityId: string
    chunkId: string
    association: 'direct' | 'page'
    confidence: number
    similarity: number
    anchorKeys?: string[]
    certainty?: 'likely' | 'uncertain'
    witnessChunkId?: string
}

const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim().length > 0

export const parseNamedEntitySearchEvidence = (
    rawEvidence: unknown,
): NamedEntitySearchEvidence[] => {
    if (rawEvidence == null) {
        return []
    }
    if (!Array.isArray(rawEvidence)) {
        throw new Error('Invalid named entity search evidence payload')
    }

    return rawEvidence.map((value): NamedEntitySearchEvidence => {
        if (
            value == null ||
            typeof value !== 'object' ||
            Array.isArray(value)
        ) {
            throw new Error('Invalid named entity search evidence record')
        }
        const {
            namedEntityId,
            mentionKey,
            role,
            sourceContentEntityId,
            chunkId,
            association,
            confidence,
            similarity,
            anchorKeys,
            certainty,
            witnessChunkId,
        } = value as Record<string, unknown>
        if (
            !isNonEmptyString(namedEntityId) ||
            !isNonEmptyString(mentionKey) ||
            !isNonEmptyString(sourceContentEntityId) ||
            !isNonEmptyString(chunkId) ||
            (role !== 'subject' &&
                role !== 'reference' &&
                role !== 'excluded') ||
            (association !== 'direct' && association !== 'page') ||
            typeof confidence !== 'number' ||
            !Number.isFinite(confidence) ||
            confidence < 0 ||
            confidence > 1 ||
            typeof similarity !== 'number' ||
            !Number.isFinite(similarity) ||
            (anchorKeys != null &&
                (!Array.isArray(anchorKeys) ||
                    !anchorKeys.every(isNonEmptyString))) ||
            (certainty != null &&
                certainty !== 'likely' &&
                certainty !== 'uncertain') ||
            (witnessChunkId != null && !isNonEmptyString(witnessChunkId))
        ) {
            throw new Error('Invalid named entity search evidence record')
        }
        return {
            namedEntityId,
            mentionKey,
            role,
            sourceContentEntityId,
            chunkId,
            association,
            confidence,
            similarity,
            ...(anchorKeys == null ? {} : { anchorKeys }),
            ...(certainty == null ? {} : { certainty }),
            ...(witnessChunkId == null ? {} : { witnessChunkId }),
        }
    })
}
