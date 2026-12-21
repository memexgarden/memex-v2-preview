import type {
    AutoTaggingConditionExpression,
    RelevanceRubric,
} from '@app/common/features/auto-tagging/types'
import type { PersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'

export type AutoTagRuleRow = {
    id: string
    user_id: string
    tag_id: string
    tag_name: string
    add_tag_ids: string[]
    add_tag_names: string[]
    text_queries: string[]
    ai_prompt: string | null
    content_types: PersistedContentEntityType[]
    condition_expression: AutoTaggingConditionExpression | null
    relevance_rubric: RelevanceRubric | null
    classification_revision: number | null
    relevance_view_id: string | null
    relevance_ai_filter_id: string | null
}

export type AutoTagContentContext = {
    contentEntityId: string
    contentType: string
    metadata: Record<string, unknown>
    summaryTexts: string[]
    chunkTexts: string[]
}

export type AutoTaggingBackfillCandidate = {
    userLibraryId: string
    contentEntityId: string
    contentType: string
    contentTitle: string
}

/** Persisted rows used by Logic to build the backfill candidate set. */
export type AutoTaggingBackfillRow = {
    userLibraryId: string | null
    contentEntityId: string
    contentType: string
    contentTitle: string
}

export type AutoTaggingBackfillClaim = {
    requestId: string
    userId: string
    contentEntityId: string
    contentType: string | null
    ruleId: string
}

export type AutoTaggingFailedStageRow = {
    contentEntityId: string
    error: string | null
    /** `result_payload.aiConnectionUnavailable.auto_tagging` is recorded. */
    connectionUnavailable: boolean
    finishedAt: string
}

export type AutoTaggingOutcomeRow = AutoTaggingFailedStageRow & {
    source: string
    overallStatus: string
    autoTaggingStatus: string
}

export type AutoTaggingConnectedAccountRow = {
    userId: string
    /** When the account was last validated or reconnected. */
    connectedAt: string
}

export type AutoTaggingBackfillQueueUpsertResult = {
    queuedCount: number
    updatedCount: number
}

export type AutoTaggingFolderRow = {
    id: string
    userId: string | null
    members: unknown[]
}

export type AutoTaggingViewRow = {
    id: string
    userId: string
    expression: unknown
}

export type AutoTaggingContentEntityRow = {
    id: string
    type: string
    metadata: Record<string, unknown>
}

export type AutoTaggingContentChunkRow = {
    contentEntityId: string
    text: string
}
