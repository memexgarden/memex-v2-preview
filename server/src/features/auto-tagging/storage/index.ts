import type { BackendDatabaseClient } from '../../../types/database'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type {
    AutoTaggingBackfillQueueItem,
    AutoTaggingBackfillTarget,
} from '@app/common/features/auto-tagging/types'
import { isAutoTaggingConditionExpression } from '@app/common/features/auto-tagging/types'
import { requireSearchChunkText } from '@app/common/features/search/utils/search-chunk-text'
import {
    normalizeRelevanceRubric,
    type RelevanceRubric,
} from '@app/common/features/auto-tagging/types'
import { isPersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import type {
    AutoTagRuleRow,
    AutoTaggingBackfillCandidate,
    AutoTaggingBackfillRow,
    AutoTaggingBackfillClaim,
    AutoTaggingFailedStageRow,
    AutoTaggingOutcomeRow,
    AutoTaggingConnectedAccountRow,
    AutoTaggingBackfillQueueUpsertResult,
    AutoTaggingFolderRow,
    AutoTaggingViewRow,
    AutoTaggingContentEntityRow,
    AutoTaggingContentChunkRow,
} from './types'

export type * from './types'

const BACKFILL_QUEUE_SOURCE = 'auto-tagging-backfill'
const BACKFILL_PAGE_SIZE = 1000
const BACKFILL_IN_FILTER_CHUNK_SIZE = 500

function toCommonJson(value: unknown): CommonJson {
    return value as CommonJson
}

function toRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function normalizeStringIds(ids: readonly string[]): string[] {
    return [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ]
}

function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += chunkSize) {
        chunks.push(items.slice(index, index + chunkSize))
    }
    return chunks
}

function pickContentTitle(params: {
    metadata: Record<string, unknown>
    contentType: string
}): string {
    for (const key of ['title', 'name', 'pageTitle', 'sourceTitle']) {
        const value = params.metadata[key]
        if (typeof value === 'string' && value.trim().length > 0) {
            return value.trim()
        }
    }

    for (const key of ['url', 'source_url', 'canonicalUrl']) {
        const value = params.metadata[key]
        if (typeof value === 'string' && value.trim().length > 0) {
            return value.trim()
        }
    }

    return `${params.contentType || 'Saved'} content`
}

function getPayloadRuleId(payload: unknown): string | null {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return null
    }
    const ruleId = (payload as Record<string, unknown>).rule_id
    return typeof ruleId === 'string' && ruleId.trim().length > 0
        ? ruleId.trim()
        : null
}

function toQueueOverallStatus(
    status: string,
): AutoTaggingBackfillQueueItem['overallStatus'] {
    if (
        status === 'queued' ||
        status === 'running' ||
        status === 'completed' ||
        status === 'failed'
    ) {
        return status
    }
    return 'queued'
}

function toQueueStageStatus(
    status: string,
): AutoTaggingBackfillQueueItem['autoTaggingStatus'] {
    if (
        status === 'pending' ||
        status === 'running' ||
        status === 'completed' ||
        status === 'failed' ||
        status === 'skipped'
    ) {
        return status
    }
    return 'pending'
}

export class AutoTaggingStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async getContentType(contentEntityId: string): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('type')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data?.type ?? null
    }

    async getActiveRules(userId: string): Promise<AutoTagRuleRow[]> {
        const { data, error } = await this.db
            .from('user_auto_tagging_rules')
            .select(
                'id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression',
            )
            .eq('user_id', userId)
            .eq('enabled', true)

        if (error) {
            throw error
        }

        return this.attachTagNames(data ?? [])
    }

    async getEnabledRulesByIds(params: {
        userId: string
        ruleIds: string[]
    }): Promise<AutoTagRuleRow[]> {
        return this.getRulesByIdsForUser({
            ...params,
            enabledOnly: true,
        })
    }

    private async getRulesByIdsForUser(params: {
        userId: string
        ruleIds: string[]
        enabledOnly: boolean
    }): Promise<AutoTagRuleRow[]> {
        const ruleIds = normalizeStringIds(params.ruleIds)
        if (ruleIds.length === 0) {
            return []
        }

        let query = this.db
            .from('user_auto_tagging_rules')
            .select(
                'id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression',
            )
            .eq('user_id', params.userId)
            .in('id', ruleIds)

        if (params.enabledOnly) {
            query = query.eq('enabled', true)
        }

        const { data, error } = await query
        if (error) {
            throw error
        }

        return this.attachTagNames(data ?? [])
    }

    private async attachTagNames(
        rules: Array<{
            id: string
            user_id: string
            tag_id: string | null
            add_tag_ids: string[] | null
            text_queries: string[] | null
            ai_prompt: string | null
            content_types: string[] | null
            condition_expression: unknown
        }>,
    ): Promise<AutoTagRuleRow[]> {
        const tagIds = [
            ...new Set(
                rules.flatMap((row) => [
                    ...(row.tag_id ? [row.tag_id] : []),
                    ...(Array.isArray(row.add_tag_ids) ? row.add_tag_ids : []),
                ]),
            ),
        ]
        if (tagIds.length === 0) {
            return []
        }

        const { data: tagRows, error: tagError } = await this.db
            .from('user_tags')
            .select('id, name')
            .in('id', tagIds)

        if (tagError) {
            throw tagError
        }

        const tagNamesById = new Map(
            (tagRows ?? []).map((row) => [row.id, row.name]),
        )

        const ruleIds = rules.map((rule) => rule.id)
        const { data: artifactRows, error: artifactError } = await this.db
            .from('view_ai_filter_artifacts')
            .select('auto_tagging_rule_id, view_id, ai_filter_id')
            .in('auto_tagging_rule_id', ruleIds)
        if (artifactError) {
            throw artifactError
        }
        const viewIds = [
            ...new Set(
                (artifactRows ?? []).map((artifact) => artifact.view_id),
            ),
        ]
        const { data: viewRows, error: viewError } = viewIds.length
            ? await this.db
                  .from('views')
                  .select('id, revision, ai_filters')
                  .in('id', viewIds)
            : { data: [], error: null }
        if (viewError) {
            throw viewError
        }
        const viewsById = new Map(
            (viewRows ?? []).map((view) => [view.id, view]),
        )
        const relevanceByRuleId = new Map<
            string,
            {
                rubric: RelevanceRubric
                revision: number
                viewId: string
                aiFilterId: string
            }
        >()
        for (const artifact of artifactRows ?? []) {
            const view = viewsById.get(artifact.view_id)
            if (!view || !Array.isArray(view.ai_filters)) continue
            const filter = view.ai_filters
                .map(toRecord)
                .find((value) => value.id === artifact.ai_filter_id)
            if (!filter?.relevanceRubric) continue
            relevanceByRuleId.set(artifact.auto_tagging_rule_id, {
                rubric: normalizeRelevanceRubric(filter.relevanceRubric),
                revision:
                    typeof filter.relevanceRevision === 'number' &&
                    Number.isSafeInteger(filter.relevanceRevision) &&
                    filter.relevanceRevision > 0
                        ? filter.relevanceRevision
                        : view.revision,
                viewId: artifact.view_id,
                aiFilterId: artifact.ai_filter_id,
            })
        }

        return rules.flatMap((row) => {
            // A rule without a tag is off; it has nothing to add.
            if (row.tag_id == null) return []
            const tagName = tagNamesById.get(row.tag_id)
            const addTagIds = Array.isArray(row.add_tag_ids)
                ? row.add_tag_ids
                : []
            const resolvedAddTagIds =
                addTagIds.length > 0 ? addTagIds : [row.tag_id]
            const addTagNames = resolvedAddTagIds
                .map((tagId) => tagNamesById.get(tagId))
                .filter((name): name is string => typeof name === 'string')
            if (!tagName || addTagNames.length === 0) {
                return []
            }
            const relevance = relevanceByRuleId.get(row.id)
            return [
                {
                    id: row.id,
                    user_id: row.user_id,
                    tag_id: row.tag_id,
                    tag_name: tagName,
                    add_tag_ids: resolvedAddTagIds,
                    add_tag_names: addTagNames,
                    text_queries: Array.isArray(row.text_queries)
                        ? row.text_queries
                        : [],
                    ai_prompt: row.ai_prompt ?? null,
                    content_types: Array.isArray(row.content_types)
                        ? row.content_types.filter(isPersistedContentEntityType)
                        : [],
                    condition_expression: isAutoTaggingConditionExpression(
                        row.condition_expression,
                    )
                        ? row.condition_expression
                        : null,
                    relevance_rubric: relevance?.rubric ?? null,
                    classification_revision: relevance?.revision ?? null,
                    relevance_view_id: relevance?.viewId ?? null,
                    relevance_ai_filter_id: relevance?.aiFilterId ?? null,
                },
            ]
        })
    }

    async getTagIdsByUserLibraryIds(
        userLibraryIds: string[],
    ): Promise<Map<string, Set<string>>> {
        const normalizedIds = normalizeStringIds(userLibraryIds)
        const result = new Map<string, Set<string>>()
        if (normalizedIds.length === 0) {
            return result
        }

        for (const chunk of chunkArray(
            normalizedIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('user_content_entity_tags')
                .select('user_library_id, tag_id')
                .in('user_library_id', chunk)

            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (!row.user_library_id || !row.tag_id) {
                    continue
                }
                const tags =
                    result.get(row.user_library_id) ?? new Set<string>()
                tags.add(row.tag_id)
                result.set(row.user_library_id, tags)
            }
        }

        return result
    }

    async getTagIdsByContentEntityIds(params: {
        userId: string
        contentEntityIds: string[]
    }): Promise<Map<string, Set<string>>> {
        const normalizedIds = normalizeStringIds(params.contentEntityIds)
        const result = new Map<string, Set<string>>()
        if (normalizedIds.length === 0) {
            return result
        }

        for (const chunk of chunkArray(
            normalizedIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('user_content_entity_tags')
                .select('content_entity_id, tag_id')
                .eq('user_id', params.userId)
                .in('content_entity_id', chunk)

            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (!row.content_entity_id || !row.tag_id) {
                    continue
                }
                const tags =
                    result.get(row.content_entity_id) ?? new Set<string>()
                tags.add(row.tag_id)
                result.set(row.content_entity_id, tags)
            }
        }

        return result
    }

    async getTagClassificationRevisionsByContentEntityIds(params: {
        userId: string
        contentEntityIds: string[]
        tagIds: string[]
    }): Promise<Map<string, Map<string, number | null>>> {
        const contentEntityIds = normalizeStringIds(params.contentEntityIds)
        const tagIds = normalizeStringIds(params.tagIds)
        const result = new Map<string, Map<string, number | null>>()
        if (contentEntityIds.length === 0 || tagIds.length === 0) return result

        for (const chunk of chunkArray(
            contentEntityIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('user_content_entity_tags')
                .select('content_entity_id, tag_id, classification_revision')
                .eq('user_id', params.userId)
                .in('content_entity_id', chunk)
                .in('tag_id', tagIds)
            if (error) throw error

            for (const row of data ?? []) {
                const revisions =
                    result.get(row.content_entity_id) ??
                    new Map<string, number | null>()
                revisions.set(row.tag_id, row.classification_revision)
                result.set(row.content_entity_id, revisions)
            }
        }
        return result
    }

    async getRelevanceClassificationsByContentEntityIds(params: {
        ruleId: string
        contentEntityIds: string[]
    }): Promise<
        Map<string, { revision: number; relevanceScore: number | null }>
    > {
        const contentEntityIds = normalizeStringIds(params.contentEntityIds)
        const result = new Map<
            string,
            { revision: number; relevanceScore: number | null }
        >()
        if (contentEntityIds.length === 0) return result

        for (const chunk of chunkArray(
            contentEntityIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('view_ai_filter_classifications')
                .select(
                    'content_entity_id, classification_revision, relevance_score',
                )
                .eq('auto_tagging_rule_id', params.ruleId)
                .in('content_entity_id', chunk)
            if (error) throw error
            for (const row of data ?? []) {
                const current = result.get(row.content_entity_id)
                if (
                    !current ||
                    row.classification_revision > current.revision
                ) {
                    result.set(row.content_entity_id, {
                        revision: row.classification_revision,
                        relevanceScore: row.relevance_score,
                    })
                }
            }
        }
        return result
    }

    async upsertRelevanceClassifications(params: {
        userId: string
        contentEntityId: string
        classifications: Array<{
            ruleId: string
            viewId: string
            aiFilterId: string
            revision: number
            relevanceScore: 1 | 2 | 3 | 4 | 5 | null
            explanation: string
        }>
    }): Promise<void> {
        if (params.classifications.length === 0) return
        const { error } = await this.db
            .from('view_ai_filter_classifications')
            .upsert(
                params.classifications.map((classification) => ({
                    user_id: params.userId,
                    view_id: classification.viewId,
                    ai_filter_id: classification.aiFilterId,
                    auto_tagging_rule_id: classification.ruleId,
                    content_entity_id: params.contentEntityId,
                    classification_revision: classification.revision,
                    relevance_score: classification.relevanceScore,
                    explanation: classification.explanation,
                    classified_at: new Date().toISOString(),
                })),
                {
                    onConflict:
                        'auto_tagging_rule_id,content_entity_id,classification_revision',
                },
            )
        if (error) throw error
    }

    async removeTagsFromContentEntity(params: {
        userId: string
        contentEntityId: string
        tagIds: string[]
    }): Promise<void> {
        const tagIds = normalizeStringIds(params.tagIds)
        if (tagIds.length === 0) return
        const { error } = await this.db
            .from('user_content_entity_tags')
            .delete()
            .eq('user_id', params.userId)
            .eq('content_entity_id', params.contentEntityId)
            .in('tag_id', tagIds)
        if (error) throw error
    }

    async upsertBackfillQueueRows(params: {
        userId: string
        ruleId: string
        target: AutoTaggingBackfillTarget
        batchId: string
        candidates: AutoTaggingBackfillCandidate[]
    }): Promise<AutoTaggingBackfillQueueUpsertResult> {
        if (params.candidates.length === 0) {
            return { queuedCount: 0, updatedCount: 0 }
        }

        const existingRequestIdsByContentId =
            await this.listActiveBackfillRequestIds({
                userId: params.userId,
                ruleId: params.ruleId,
                contentEntityIds: params.candidates.map(
                    (candidate) => candidate.contentEntityId,
                ),
            })
        const now = new Date().toISOString()
        let updatedCount = 0
        const rowsToInsert: Array<{
            source: string
            user_id: string
            content_entity_id: string
            content_type: string
            original_payload: CommonJson
            result_payload: CommonJson
            current_stage: string
            overall_status: string
            fetch_status: string
            fetch_finished_at: string
            enrichment_status: string
            enrichment_finished_at: string
            indexing_status: string
            indexing_finished_at: string
            auto_tagging_status: string
            auto_tagging_attempts: number
            auto_tagging_error: null
            auto_tagging_started_at: null
            auto_tagging_finished_at: null
            last_error_stage: null
            last_error_message: null
        }> = []

        for (const candidate of params.candidates) {
            const payload = {
                rule_id: params.ruleId,
                target: params.target,
                content_entity_id: candidate.contentEntityId,
                user_library_id: candidate.userLibraryId,
                batch_id: params.batchId,
            }
            const resultPayload = {
                autoTaggingBackfill: {
                    ruleId: params.ruleId,
                    batchId: params.batchId,
                },
            }
            const existingRequestId = existingRequestIdsByContentId.get(
                candidate.contentEntityId,
            )
            if (existingRequestId) {
                const { data, error } = await this.db
                    .from('content_processing_requests')
                    .update({
                        current_stage: 'auto_tagging',
                        overall_status: 'queued',
                        fetch_status: 'skipped',
                        fetch_finished_at: now,
                        enrichment_status: 'skipped',
                        enrichment_finished_at: now,
                        indexing_status: 'skipped',
                        indexing_finished_at: now,
                        auto_tagging_status: 'pending',
                        auto_tagging_attempts: 0,
                        auto_tagging_error: null,
                        auto_tagging_started_at: null,
                        auto_tagging_finished_at: null,
                        last_error_stage: null,
                        last_error_message: null,
                        original_payload: toCommonJson(payload),
                        result_payload: toCommonJson(resultPayload),
                    })
                    .eq('id', existingRequestId)
                    .eq('overall_status', 'queued')
                    .eq('auto_tagging_status', 'pending')
                    .select('id')
                    .maybeSingle()

                if (error) {
                    throw error
                }
                if (data) updatedCount += 1
                continue
            }

            rowsToInsert.push({
                source: BACKFILL_QUEUE_SOURCE,
                user_id: params.userId,
                content_entity_id: candidate.contentEntityId,
                content_type: candidate.contentType,
                original_payload: toCommonJson(payload),
                result_payload: toCommonJson(resultPayload),
                current_stage: 'auto_tagging',
                overall_status: 'queued',
                fetch_status: 'skipped',
                fetch_finished_at: now,
                enrichment_status: 'skipped',
                enrichment_finished_at: now,
                indexing_status: 'skipped',
                indexing_finished_at: now,
                auto_tagging_status: 'pending',
                auto_tagging_attempts: 0,
                auto_tagging_error: null,
                auto_tagging_started_at: null,
                auto_tagging_finished_at: null,
                last_error_stage: null,
                last_error_message: null,
            })
        }

        for (const chunk of chunkArray(rowsToInsert, BACKFILL_PAGE_SIZE)) {
            const { error } = await this.db
                .from('content_processing_requests')
                .insert(chunk)

            if (error) {
                throw error
            }
        }

        return {
            queuedCount: rowsToInsert.length,
            updatedCount,
        }
    }

    async listBackfillQueue(params: {
        userId: string
        limit: number
        offset: number
        includeCompleted: boolean
    }): Promise<AutoTaggingBackfillQueueItem[]> {
        let query = this.db
            .from('content_processing_requests')
            .select(
                'id, content_entity_id, content_type, original_payload, overall_status, auto_tagging_status, auto_tagging_error, last_error_message, created_at, updated_at, auto_tagging_finished_at',
            )
            .eq('source', BACKFILL_QUEUE_SOURCE)
            .eq('user_id', params.userId)
            .order('updated_at', { ascending: false })
            .range(params.offset, params.offset + params.limit - 1)
            .limit(params.limit)

        if (!params.includeCompleted) {
            query = query.neq('overall_status', 'completed')
        }

        const { data, error } = await query
        if (error) {
            throw error
        }

        const rows = data ?? []
        const contentEntityIds = normalizeStringIds(
            rows
                .map((row) => row.content_entity_id)
                .filter((id): id is string => typeof id === 'string'),
        )
        const ruleIds = normalizeStringIds(
            rows
                .map((row) => getPayloadRuleId(row.original_payload))
                .filter((id): id is string => typeof id === 'string'),
        )
        const [contentRowsById, rulesById] = await Promise.all([
            this.getContentRowsById(contentEntityIds),
            this.getRulesByIdsForUser({
                userId: params.userId,
                ruleIds,
                enabledOnly: false,
            }),
        ])
        const ruleNamesById = new Map(
            rulesById.map((rule) => [
                rule.id,
                rule.add_tag_names.join(', ') || rule.tag_name,
            ]),
        )

        return rows.flatMap((row) => {
            if (!row.content_entity_id) {
                return []
            }
            const contentRow = contentRowsById.get(row.content_entity_id)
            const ruleId = getPayloadRuleId(row.original_payload) ?? ''
            return [
                {
                    requestId: row.id,
                    contentEntityId: row.content_entity_id,
                    contentType: row.content_type ?? contentRow?.type ?? null,
                    contentTitle:
                        contentRow?.contentTitle ??
                        `${row.content_type ?? 'Saved'} content`,
                    ruleId,
                    ruleName: ruleNamesById.get(ruleId) ?? 'Auto-tag rule',
                    overallStatus: toQueueOverallStatus(row.overall_status),
                    autoTaggingStatus: toQueueStageStatus(
                        row.auto_tagging_status,
                    ),
                    error:
                        row.auto_tagging_error ??
                        row.last_error_message ??
                        null,
                    createdAt: row.created_at,
                    updatedAt: row.updated_at,
                    finishedAt: row.auto_tagging_finished_at,
                },
            ]
        })
    }

    async claimBackfillRequests(params: {
        limit: number
        staleAfterMinutes: number
    }): Promise<AutoTaggingBackfillClaim[]> {
        const { data, error } = await this.db.rpc(
            'claim_auto_tagging_backfill_requests',
            {
                p_limit: params.limit,
                p_stale_after_minutes: params.staleAfterMinutes,
            },
        )

        if (error) {
            throw error
        }

        return (data ?? []).flatMap((row) => {
            if (!row.user_id || !row.content_entity_id || !row.rule_id) {
                return []
            }
            return [
                {
                    requestId: row.request_id,
                    userId: row.user_id,
                    contentEntityId: row.content_entity_id,
                    contentType: row.content_type,
                    ruleId: row.rule_id,
                },
            ]
        })
    }

    async listSavedBackfillRows(params: {
        userId: string
        contentEntityIds?: string[]
    }): Promise<AutoTaggingBackfillRow[]> {
        const contentEntityIds =
            params.contentEntityIds == null
                ? undefined
                : normalizeStringIds(params.contentEntityIds)
        if (contentEntityIds && contentEntityIds.length === 0) {
            return []
        }

        const rows: unknown[] = []
        if (!contentEntityIds) {
            let offset = 0
            while (true) {
                const { data, error } = await this.db
                    .from('user_content_entities')
                    .select(
                        'id, content_id, content_entities!inner(id, type, metadata)',
                    )
                    .eq('user_id', params.userId)
                    .order('id')
                    .range(offset, offset + BACKFILL_PAGE_SIZE - 1)

                if (error) {
                    throw error
                }

                rows.push(...(data ?? []))
                if ((data ?? []).length < BACKFILL_PAGE_SIZE) {
                    break
                }
                offset += BACKFILL_PAGE_SIZE
            }
        } else {
            for (const chunk of chunkArray(
                contentEntityIds,
                BACKFILL_IN_FILTER_CHUNK_SIZE,
            )) {
                const { data, error } = await this.db
                    .from('user_content_entities')
                    .select(
                        'id, content_id, content_entities!inner(id, type, metadata)',
                    )
                    .eq('user_id', params.userId)
                    .in('content_id', chunk)

                if (error) {
                    throw error
                }
                rows.push(...(data ?? []))
            }
        }

        return this.mapBackfillRows(rows)
    }

    private mapBackfillRows(rows: unknown[]): AutoTaggingBackfillRow[] {
        return rows.flatMap((row) => {
            const record = row as {
                id?: unknown
                content_id?: unknown
                content_entities?: unknown
            }
            const entity = Array.isArray(record.content_entities)
                ? record.content_entities[0]
                : record.content_entities
            if (!entity || typeof entity !== 'object') {
                return []
            }
            const entityRecord = entity as {
                id?: unknown
                type?: unknown
                metadata?: unknown
            }
            const userLibraryId = record.id
            const contentEntityId = record.content_id ?? entityRecord.id
            const contentType = entityRecord.type
            if (
                typeof userLibraryId !== 'string' ||
                typeof contentEntityId !== 'string' ||
                typeof contentType !== 'string'
            ) {
                return []
            }

            const metadata = toRecord(entityRecord.metadata)
            return [
                {
                    userLibraryId,
                    contentEntityId,
                    contentType,
                    contentTitle: pickContentTitle({
                        metadata,
                        contentType,
                    }),
                },
            ]
        })
    }

    /** The subset of ids the user may read. Owning a rule grants no content. */
    async listReadableContentEntityIds(params: {
        userId: string
        contentEntityIds: string[]
    }): Promise<string[]> {
        const readableIds: string[] = []
        for (const chunk of chunkArray(
            normalizeStringIds(params.contentEntityIds),
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db.rpc(
                'memex_accessible_content_ids',
                { p_user_id: params.userId, p_content_ids: chunk },
            )

            if (error) {
                throw error
            }
            readableIds.push(...(data ?? []))
        }
        return readableIds
    }

    async listContentEntityBackfillRows(params: {
        userId: string
        contentEntityIds: string[]
    }): Promise<AutoTaggingBackfillRow[]> {
        const contentEntityIds = normalizeStringIds(
            await this.listReadableContentEntityIds(params),
        )
        if (contentEntityIds.length === 0) {
            return []
        }

        const [contentRows, userLibraryIdsByContentId] = await Promise.all([
            this.listContentEntityRows(contentEntityIds),
            this.getUserLibraryIdsByContentIds({
                userId: params.userId,
                contentEntityIds,
            }),
        ])
        const contentRowsById = new Map(
            contentRows.map((contentRow) => [contentRow.id, contentRow]),
        )
        return contentEntityIds.flatMap((contentEntityId) => {
            const contentRow = contentRowsById.get(contentEntityId)
            if (!contentRow) {
                return []
            }
            return [
                {
                    userLibraryId:
                        userLibraryIdsByContentId.get(contentEntityId) ?? null,
                    contentEntityId,
                    contentType: contentRow.type,
                    contentTitle: pickContentTitle({
                        metadata: contentRow.metadata,
                        contentType: contentRow.type,
                    }),
                },
            ]
        })
    }

    private async getUserLibraryIdsByContentIds(params: {
        userId: string
        contentEntityIds: string[]
    }): Promise<Map<string, string>> {
        const result = new Map<string, string>()
        const contentEntityIds = normalizeStringIds(params.contentEntityIds)
        if (contentEntityIds.length === 0) {
            return result
        }

        for (const chunk of chunkArray(
            contentEntityIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('user_content_entities')
                .select('id, content_id')
                .eq('user_id', params.userId)
                .in('content_id', chunk)

            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (
                    typeof row.content_id === 'string' &&
                    typeof row.id === 'string'
                ) {
                    result.set(row.content_id, row.id)
                }
            }
        }

        return result
    }

    async listBackfillFolderRows(
        folderIds: string[],
    ): Promise<AutoTaggingFolderRow[]> {
        const ids = normalizeStringIds(folderIds)
        if (ids.length === 0) {
            return []
        }
        const { data, error } = await this.db
            .from('user_folders')
            .select('id, user_id, members')
            .in('id', ids)

        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.id,
            userId: row.user_id,
            members: Array.isArray(row.members) ? row.members : [],
        }))
    }

    async listTagTargetContentEntityIds(params: {
        userId: string
        tagIds: string[]
    }): Promise<string[]> {
        const tagIds = normalizeStringIds(params.tagIds)
        if (tagIds.length === 0) {
            return []
        }

        const contentEntityIds: string[] = []
        for (const chunk of chunkArray(tagIds, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
            let offset = 0
            while (true) {
                const { data, error } = await this.db
                    .from('user_content_entity_tags')
                    .select('content_entity_id')
                    .eq('user_id', params.userId)
                    .in('tag_id', chunk)
                    .order('id')
                    .range(offset, offset + BACKFILL_PAGE_SIZE - 1)

                if (error) {
                    throw error
                }

                const rows = data ?? []
                contentEntityIds.push(
                    ...rows.map((row) => row.content_entity_id),
                )
                if (rows.length < BACKFILL_PAGE_SIZE) {
                    break
                }
                offset += BACKFILL_PAGE_SIZE
            }
        }

        return normalizeStringIds(contentEntityIds)
    }

    async getBackfillView(viewId: string): Promise<AutoTaggingViewRow | null> {
        const { data, error } = await this.db
            .from('views')
            .select('id, user_id, scope')
            .eq('id', viewId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data
            ? {
                  id: data.id,
                  userId: data.user_id,
                  expression: toRecord(data.scope).expression,
              }
            : null
    }

    async getSharedViewResourceId(viewId: string): Promise<string | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('id')
            .eq('resource_type', 'view')
            .eq('view_id', viewId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data?.id ?? null
    }

    async hasActiveSharedViewGrant(params: {
        userId: string
        sharedResourceId: string
    }): Promise<boolean> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('id')
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.userId)
            .is('revoked_at', null)
            .maybeSingle()

        if (error) {
            throw error
        }
        return Boolean(data?.id)
    }

    async listViewExpressionContentEntityIds(params: {
        expression: unknown
        viewOwnerId: string
        tagUserIds: string[]
        universeContentEntityIds: string[]
    }): Promise<string[]> {
        const { data, error } = await this.db.rpc(
            'memex_search_view_expression_content_ids',
            {
                p_expression: toCommonJson(params.expression),
                p_view_owner_id: params.viewOwnerId,
                p_tag_user_ids: normalizeStringIds(params.tagUserIds),
                p_universe_content_ids: params.universeContentEntityIds,
            },
        )

        if (error) {
            throw error
        }

        return normalizeStringIds(
            (data ?? [])
                .map((row) => row.content_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }

    async listUserLibraryContentEntityIds(userId: string): Promise<string[]> {
        const ids: string[] = []
        let offset = 0
        while (true) {
            const { data, error } = await this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', userId)
                .order('id')
                .range(offset, offset + BACKFILL_PAGE_SIZE - 1)

            if (error) {
                throw error
            }

            ids.push(
                ...(data ?? [])
                    .map((row) => row.content_id)
                    .filter((id): id is string => typeof id === 'string'),
            )
            if ((data ?? []).length < BACKFILL_PAGE_SIZE) {
                break
            }
            offset += BACKFILL_PAGE_SIZE
        }

        return normalizeStringIds(ids)
    }

    async listFailedAutoTaggingRows(params: {
        userId: string
        failedSince?: string
    }): Promise<AutoTaggingFailedStageRow[]> {
        const rows: AutoTaggingFailedStageRow[] = []
        let offset = 0
        while (true) {
            let query = this.db
                .from('content_processing_requests')
                .select(
                    'content_entity_id, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging',
                )
                .eq('user_id', params.userId)
                .eq('auto_tagging_status', 'failed')
                .not('content_entity_id', 'is', null)
            if (params.failedSince) {
                query = query.gte(
                    'auto_tagging_finished_at',
                    params.failedSince,
                )
            }
            const { data, error } = await query
                .order('created_at', { ascending: true })
                .range(offset, offset + BACKFILL_PAGE_SIZE - 1)
            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (!row.content_entity_id) {
                    continue
                }
                rows.push({
                    contentEntityId: row.content_entity_id,
                    error: row.auto_tagging_error,
                    connectionUnavailable: row.connection_unavailable != null,
                    finishedAt: row.auto_tagging_finished_at ?? row.updated_at,
                })
            }
            if ((data ?? []).length < BACKFILL_PAGE_SIZE) {
                break
            }
            offset += BACKFILL_PAGE_SIZE
        }
        return rows
    }

    /** Reads the user's auto-tagging outcomes in ID batches, subject to the PostgREST row limit per query. */
    async listAutoTaggingOutcomeRows(params: {
        userId: string
        contentEntityIds: string[]
    }): Promise<AutoTaggingOutcomeRow[]> {
        const rows: AutoTaggingOutcomeRow[] = []
        for (const chunk of chunkArray(
            normalizeStringIds(params.contentEntityIds),
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('content_processing_requests')
                .select(
                    'content_entity_id, source, overall_status, auto_tagging_status, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging',
                )
                .eq('user_id', params.userId)
                .in('content_entity_id', chunk)
            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (!row.content_entity_id) {
                    continue
                }
                rows.push({
                    contentEntityId: row.content_entity_id,
                    source: row.source,
                    overallStatus: row.overall_status,
                    autoTaggingStatus: row.auto_tagging_status,
                    error: row.auto_tagging_error,
                    connectionUnavailable: row.connection_unavailable != null,
                    finishedAt: row.auto_tagging_finished_at ?? row.updated_at,
                })
            }
        }
        return rows
    }

    /**
     * Connected AI runtime accounts, without credentials. `connectedSince`
     * keeps only accounts validated (or reconnected) at or after that time.
     */
    async listConnectedAiRuntimeConnections(params: {
        userId?: string
        connectedSince?: string
    }): Promise<AutoTaggingConnectedAccountRow[]> {
        let query = this.db
            .from('ai_runtime_connections')
            .select('user_id, validated_at, updated_at')
            .eq('status', 'connected')
            .order('id')
        if (params.userId) {
            query = query.eq('user_id', params.userId)
        }
        if (params.connectedSince) {
            query = query.gte('validated_at', params.connectedSince)
        }
        const connections: AutoTaggingConnectedAccountRow[] = []
        let offset = 0
        while (true) {
            const { data, error } = await query.range(
                offset,
                offset + BACKFILL_PAGE_SIZE - 1,
            )
            if (error) {
                throw error
            }
            const rows = data ?? []
            connections.push(
                ...rows.map((row) => ({
                    userId: row.user_id,
                    connectedAt: row.validated_at ?? row.updated_at,
                })),
            )
            if (rows.length < BACKFILL_PAGE_SIZE) {
                return connections
            }
            offset += BACKFILL_PAGE_SIZE
        }
    }

    private async listActiveBackfillRequestIds(params: {
        userId: string
        ruleId: string
        contentEntityIds: string[]
    }): Promise<Map<string, string>> {
        const requestIdsByContentId = new Map<string, string>()
        const contentEntityIds = normalizeStringIds(params.contentEntityIds)
        if (contentEntityIds.length === 0) {
            return requestIdsByContentId
        }

        for (const chunk of chunkArray(
            contentEntityIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('content_processing_requests')
                .select('id, content_entity_id')
                .eq('source', BACKFILL_QUEUE_SOURCE)
                .eq('user_id', params.userId)
                .filter('original_payload->>rule_id', 'eq', params.ruleId)
                .in('overall_status', ['queued', 'running'])
                .in('content_entity_id', chunk)
                .order('created_at', { ascending: false })

            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                if (!row.content_entity_id) {
                    continue
                }
                if (!requestIdsByContentId.has(row.content_entity_id)) {
                    requestIdsByContentId.set(row.content_entity_id, row.id)
                }
            }
        }

        return requestIdsByContentId
    }

    private async getContentRowsById(
        contentEntityIds: string[],
    ): Promise<Map<string, { type: string; contentTitle: string }>> {
        const rowsById = new Map<
            string,
            { type: string; contentTitle: string }
        >()
        const normalizedIds = normalizeStringIds(contentEntityIds)
        if (normalizedIds.length === 0) {
            return rowsById
        }

        for (const chunk of chunkArray(
            normalizedIds,
            BACKFILL_IN_FILTER_CHUNK_SIZE,
        )) {
            const { data, error } = await this.db
                .from('content_entities')
                .select('id, type, metadata')
                .in('id', chunk)

            if (error) {
                throw error
            }

            for (const row of data ?? []) {
                rowsById.set(row.id, {
                    type: row.type,
                    contentTitle: pickContentTitle({
                        metadata: toRecord(row.metadata),
                        contentType: row.type,
                    }),
                })
            }
        }

        return rowsById
    }

    async getContentTagIds(params: {
        userId: string
        contentEntityId: string
    }): Promise<string[]> {
        const { data: tagRows, error: tagError } = await this.db
            .from('user_content_entity_tags')
            .select('tag_id')
            .eq('user_id', params.userId)
            .eq('content_entity_id', params.contentEntityId)

        if (tagError) {
            throw tagError
        }

        return [
            ...new Set(
                (tagRows ?? [])
                    .map((row) => row.tag_id)
                    .filter(
                        (tagId): tagId is string => typeof tagId === 'string',
                    ),
            ),
        ]
    }

    async getContentEntityRow(
        contentEntityId: string,
    ): Promise<AutoTaggingContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data
            ? {
                  id: data.id,
                  type: data.type,
                  metadata: toRecord(data.metadata),
              }
            : null
    }

    async listContentEntityRows(
        contentEntityIds: string[],
    ): Promise<AutoTaggingContentEntityRow[]> {
        const ids = normalizeStringIds(contentEntityIds)
        if (ids.length === 0) {
            return []
        }

        const rows: AutoTaggingContentEntityRow[] = []
        for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
            const { data, error } = await this.db
                .from('content_entities')
                .select('id, type, metadata')
                .in('id', chunk)

            if (error) {
                throw error
            }
            rows.push(
                ...(data ?? []).map((row) => ({
                    id: row.id,
                    type: row.type,
                    metadata: toRecord(row.metadata),
                })),
            )
        }
        return rows
    }

    async listIndexedChunkRows(
        contentEntityIds: string[],
    ): Promise<AutoTaggingContentChunkRow[]> {
        const ids = normalizeStringIds(contentEntityIds)
        if (ids.length === 0) {
            return []
        }
        const rows: AutoTaggingContentChunkRow[] = []
        for (const chunk of chunkArray(ids, BACKFILL_IN_FILTER_CHUNK_SIZE)) {
            const { data, error } = await this.db
                .from('content_search_chunks')
                .select('content_entity_id, text:chunk_text, ordinal')
                .in('content_entity_id', chunk)
                .not('chunk_type', 'like', '%summary%')
                .order('ordinal', { ascending: true })

            if (error) {
                throw error
            }
            rows.push(
                ...(data ?? []).flatMap((row) =>
                    row.content_entity_id
                        ? [
                              {
                                  contentEntityId: row.content_entity_id,
                                  text: requireSearchChunkText(row).trim(),
                              },
                          ]
                        : [],
                ),
            )
        }
        return rows
    }

    async listAnnotationReferenceTargetIds(
        contentEntityId: string,
    ): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('target_id, relationship_type')
            .eq('source_id', contentEntityId)
            .or('relationship_type.eq.reference,relationship_type.is.null')

        if (error) {
            throw error
        }
        return normalizeStringIds(
            (data ?? [])
                .map((row) => row.target_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }

    async listSelectorIds(contentEntityIds: string[]): Promise<string[]> {
        const ids = normalizeStringIds(contentEntityIds)
        if (ids.length === 0) {
            return []
        }
        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .eq('type', 'selector')
            .in('id', ids)

        if (error) {
            throw error
        }
        return (data ?? [])
            .map((row) => row.id)
            .filter((id): id is string => typeof id === 'string')
    }

    async listRelationshipTargetIds(sourceIds: string[]): Promise<string[]> {
        const ids = normalizeStringIds(sourceIds)
        if (ids.length === 0) {
            return []
        }
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('target_id')
            .in('source_id', ids)

        if (error) {
            throw error
        }
        return normalizeStringIds(
            (data ?? [])
                .map((row) => row.target_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }

    async listPdfPageTexts(contentEntityId: string): Promise<string[]> {
        const { data, error } = await this.db
            .from('pdf_document_pages')
            .select('text, page_number')
            .eq('content_entity_id', contentEntityId)
            .order('page_number', { ascending: true })

        if (error) {
            throw error
        }
        return (data ?? []).map((row) => row.text?.trim() ?? '')
    }

    async getSavedUserIdsForContentEntity(
        contentEntityId: string,
    ): Promise<string[]> {
        const { data, error } = await this.db
            .from('user_content_entities')
            .select('user_id')
            .eq('content_id', contentEntityId)

        if (error) {
            throw error
        }

        return [
            ...new Set(
                (data ?? [])
                    .map((row) => row.user_id)
                    .filter(
                        (userId): userId is string =>
                            typeof userId === 'string',
                    ),
            ),
        ]
    }

    async addTagsToContentEntity(params: {
        userId: string
        contentEntityId: string
        tagIds: string[]
        tagConfidences?: Record<string, number>
        tagReasons?: Record<string, string>
        tagClassificationRevisions?: Record<string, number>
    }): Promise<void> {
        const tagIds = [...new Set(params.tagIds)]
        if (tagIds.length === 0) {
            return
        }

        const { data: libraryRows, error: libraryError } = await this.db
            .from('user_content_entities')
            .select('id')
            .eq('user_id', params.userId)
            .eq('content_id', params.contentEntityId)

        if (libraryError) {
            throw libraryError
        }

        const userLibraryId = (libraryRows ?? [])
            .map((row) => row.id)
            .find((id): id is string => typeof id === 'string')

        const buildRow = (
            tagId: string,
            confidence?: number,
            reason?: string,
        ) => ({
            ...(userLibraryId ? { user_library_id: userLibraryId } : {}),
            user_id: params.userId,
            content_entity_id: params.contentEntityId,
            tag_id: tagId,
            ...(confidence == null ? {} : { confidence }),
            ...(reason == null ? {} : { reason }),
            ...(params.tagClassificationRevisions?.[tagId] == null
                ? {}
                : {
                      classification_revision:
                          params.tagClassificationRevisions[tagId],
                  }),
        })

        const rowsWithoutConfidence = tagIds
            .filter(
                (tagId) =>
                    params.tagConfidences?.[tagId] == null &&
                    params.tagClassificationRevisions?.[tagId] == null,
            )
            .map((tagId) => buildRow(tagId))
        const rowsWithConfidence = tagIds.flatMap((tagId) => {
            const confidence = params.tagConfidences?.[tagId]
            const revision = params.tagClassificationRevisions?.[tagId]
            return confidence == null && revision == null
                ? []
                : [buildRow(tagId, confidence, params.tagReasons?.[tagId])]
        })

        const [{ error: insertError }, { error: confidenceError }] =
            await Promise.all([
                rowsWithoutConfidence.length > 0
                    ? this.db
                          .from('user_content_entity_tags')
                          .upsert(rowsWithoutConfidence, {
                              onConflict: 'user_id,tag_id,content_entity_id',
                              ignoreDuplicates: true,
                          })
                    : Promise.resolve({ error: null }),
                rowsWithConfidence.length > 0
                    ? this.db
                          .from('user_content_entity_tags')
                          .upsert(rowsWithConfidence, {
                              onConflict: 'user_id,tag_id,content_entity_id',
                          })
                    : Promise.resolve({ error: null }),
            ])

        if (insertError) {
            throw insertError
        }
        if (confidenceError) {
            throw confidenceError
        }
    }
}
