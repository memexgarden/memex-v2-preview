import {
    getNamedEntityExtractionCertaintyRank,
    normalizeNamedEntityText,
    type NamedEntityExtractionCertainty,
} from '@app/common/features/named-entities/types'
import type { NamedEntitiesStorageInterface } from '../storage/named-entities-storage'
import type { ExtractionUnit, ResolvedMention, SkippedMention } from '../types'

export async function persistNamedEntityResolution(params: {
    namedEntitiesStorage: NamedEntitiesStorageInterface
    userId: string
    contentEntityId: string
    contentRow: Record<string, unknown>
    unitsById: Map<string, ExtractionUnit>
    resolvedMentions: ResolvedMention[]
    skippedMentions: SkippedMention[]
}): Promise<void> {
    const { namedEntitiesStorage } = params
    const previousNamedEntityIds = await clearNamedEntityAssociations({
        storage: namedEntitiesStorage,
        contentEntityId: params.contentEntityId,
    })
    await clearSkippedNamedEntityMentions({
        storage: namedEntitiesStorage,
        contentEntityId: params.contentEntityId,
    })
    await persistSkippedMentions({
        storage: namedEntitiesStorage,
        contentEntityId: params.contentEntityId,
        contentRow: params.contentRow,
        unitsById: params.unitsById,
        skippedMentions: params.skippedMentions,
    })
    if (params.resolvedMentions.length === 0) {
        await refreshUserNamedEntityRollupsForContent({
            storage: namedEntitiesStorage,
            contentEntityId: params.contentEntityId,
            namedEntityIds: previousNamedEntityIds,
        })
        return
    }

    const evidenceRowsByKey = new Map<
        string,
        {
            contentEntityId: string
            searchChunkId: string
            selectorContentEntityId: string | null
            namedEntityId: string
            mentionText: string
            normalizedMention: string
            extractionCertainty: NamedEntityExtractionCertainty
        }
    >()
    for (const mention of params.resolvedMentions) {
        const unit = params.unitsById.get(mention.unitId)
        if (!unit) {
            continue
        }
        if (!unit.searchChunkId) {
            continue
        }
        const normalizedMention = normalizeNamedEntityText(mention.mentionText)
        const key = [
            params.contentEntityId,
            unit.searchChunkId,
            mention.namedEntityId,
            normalizedMention,
        ].join(':')
        const row = {
            contentEntityId: params.contentEntityId,
            searchChunkId: unit.searchChunkId,
            selectorContentEntityId: unit.selectorContentEntityId ?? null,
            namedEntityId: mention.namedEntityId,
            mentionText: mention.mentionText,
            normalizedMention,
            extractionCertainty: mention.extractionCertainty,
        }
        const existing = evidenceRowsByKey.get(key)
        if (
            !existing ||
            getNamedEntityExtractionCertaintyRank(row.extractionCertainty) >
                getNamedEntityExtractionCertaintyRank(
                    existing.extractionCertainty,
                )
        ) {
            evidenceRowsByKey.set(key, row)
        }
    }
    const evidenceRows = [...evidenceRowsByKey.values()]
    const resolvedMentionsWithUnits = params.resolvedMentions.flatMap(
        (mention) => {
            const unit = params.unitsById.get(mention.unitId)
            return unit ? [{ mention, unit }] : []
        },
    )
    if (resolvedMentionsWithUnits.length === 0) {
        await refreshUserNamedEntityRollupsForContent({
            storage: namedEntitiesStorage,
            contentEntityId: params.contentEntityId,
            namedEntityIds: previousNamedEntityIds,
        })
        return
    }

    const grouped = new Map<
        string,
        {
            extractionCertainty: NamedEntityExtractionCertainty
            evidenceCount: number
        }
    >()
    const evidenceCountByNamedEntityId = new Map<string, number>()
    for (const evidenceRow of evidenceRows) {
        evidenceCountByNamedEntityId.set(
            evidenceRow.namedEntityId,
            (evidenceCountByNamedEntityId.get(evidenceRow.namedEntityId) ?? 0) +
                1,
        )
    }
    for (const { mention } of resolvedMentionsWithUnits) {
        const existing = grouped.get(mention.namedEntityId) ?? {
            extractionCertainty: mention.extractionCertainty,
            evidenceCount: 0,
        }
        if (
            getNamedEntityExtractionCertaintyRank(mention.extractionCertainty) >
            getNamedEntityExtractionCertaintyRank(existing.extractionCertainty)
        ) {
            existing.extractionCertainty = mention.extractionCertainty
        }
        existing.evidenceCount =
            evidenceCountByNamedEntityId.get(mention.namedEntityId) ?? 0
        grouped.set(mention.namedEntityId, existing)
    }

    const rollupRows = [...grouped.entries()].map(([namedEntityId, row]) => ({
        contentEntityId: params.contentEntityId,
        namedEntityId,
        extractionCertainty: row.extractionCertainty,
        evidenceCount: row.evidenceCount,
    }))

    await namedEntitiesStorage.upsertContentEntityRollups(rollupRows)

    if (evidenceRows.length > 0) {
        await namedEntitiesStorage.insertEvidence(evidenceRows)
    }

    await refreshUserNamedEntityRollupsForContent({
        storage: namedEntitiesStorage,
        contentEntityId: params.contentEntityId,
        namedEntityIds: [
            ...previousNamedEntityIds,
            ...Array.from(grouped.keys()),
        ],
    })
}

async function clearSkippedNamedEntityMentions(params: {
    storage: NamedEntitiesStorageInterface
    contentEntityId: string
}): Promise<void> {
    await params.storage.clearSkippedMentions(params.contentEntityId)
}

async function persistSkippedMentions(params: {
    storage: NamedEntitiesStorageInterface
    contentEntityId: string
    contentRow: Record<string, unknown>
    unitsById: Map<string, ExtractionUnit>
    skippedMentions: SkippedMention[]
}): Promise<void> {
    if (params.skippedMentions.length === 0) {
        return
    }

    const indexingGenerationId =
        typeof params.contentRow.named_entity_generation_id === 'string'
            ? params.contentRow.named_entity_generation_id
            : null
    const rows = params.skippedMentions.flatMap((mention) => {
        const unit = params.unitsById.get(mention.unitId)
        if (!unit) {
            return []
        }
        return [
            {
                contentEntityId: params.contentEntityId,
                searchChunkId: unit.searchChunkId ?? null,
                selectorContentEntityId: unit.selectorContentEntityId ?? null,
                mentionText: mention.mentionText,
                normalizedMention: normalizeNamedEntityText(
                    mention.mentionText,
                ),
                kind: mention.kind,
                skipReason: mention.skipReason,
                candidateNamedEntityIds: mention.candidateNamedEntityIds,
                resolverRationale: mention.resolverRationale ?? null,
                extractionCertainty: mention.extractionCertainty,
                indexingGenerationId,
            },
        ]
    })
    if (rows.length === 0) {
        return
    }

    await params.storage.insertSkippedMentions(rows)
}

export async function clearNamedEntityAssociations(params: {
    storage: NamedEntitiesStorageInterface
    contentEntityId: string
}): Promise<string[]> {
    return params.storage.clearContentAssociations(params.contentEntityId)
}

export async function refreshUserNamedEntityRollupsForContent(params: {
    storage: NamedEntitiesStorageInterface
    contentEntityId: string
    namedEntityIds: string[]
}): Promise<void> {
    const namedEntityIds = Array.from(new Set(params.namedEntityIds))
    if (namedEntityIds.length === 0) {
        return
    }
    await params.storage.refreshUserRollupsForContent({
        contentEntityId: params.contentEntityId,
        namedEntityIds,
    })
}
