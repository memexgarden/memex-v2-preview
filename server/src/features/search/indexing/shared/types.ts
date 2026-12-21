import type { FunctionHandlerDeps } from '../../../../functions/types'
import type { ContentEntityRow } from '../../../../utils/content-entity'

export type { ContentEntityRow } from '../../../../utils/content-entity'

export type IndexContentResult = {
    success: boolean
    message?: string
    ftsUpdated?: boolean
    embeddingUpdated?: boolean
    embeddingIssue?: EmbeddingProcessingIssue
}

export type IndexContentPayload =
    | {
          content_entity_id?: string
          entity_id?: string
          type?: string
          force?: boolean
          user_id?: string
          processing_request_id?: string
          wait_for_indexing_fanout?: boolean
          cleanup_on_failure?: boolean
          preserve_stale_selector_rows?: boolean
          skip_embeddings?: boolean
          skipEmbeddings?: boolean
      }
    | {
          table: 'user_content_entities'
          type: 'INSERT'
          record?: { content_id?: string; user_id?: string }
          entity_id?: undefined
          force?: undefined
          user_id?: undefined
      }

export type NormalizedIndexRequest = {
    entityId?: string
    type?: string
    force: boolean
    payloadUserId?: string
    processingRequestId?: string
    preserveStaleSelectorRowsRequested: boolean
    skipEmbeddingsRequested: boolean
}

export type ContentEmbeddingType =
    | 'main'
    | 'reference'
    | 'chunk'
    | 'text'
    | 'video_transcript'
    | 'transcript-segment'
    | 'title'
    | 'description'
    | 'imageDescription'
    | 'videoSummary'
    | 'person'
    | 'company'
    | 'brand'
    | 'location'
    | 'summary'
    | 'metadata'
    | 'kindle'
    | 'social_handle'
    | 'social_handle_text'
    | 'social_name_text'
    | 'social_name_part'
    | `message-${number}`

export type PendingEmbedding = {
    type: ContentEmbeddingType
    text: string
    metadata?: Record<string, unknown>
    id?: string
    sourceContentEntityId?: string
    searchChunkId?: string
}

export type ResolvedEmbedding = {
    type: ContentEmbeddingType
    embedding: number[]
    entityId?: string
    sourceContentEntityId?: string
    searchChunkId?: string
    id?: string
    sourceText?: string
}

export type ContentEmbeddingLogicDeps = {
    searchWorkflow: Pick<
        FunctionHandlerDeps['searchWorkflow'],
        'prepareSearchContentChunks' | 'syncSearchContentChunks'
    >
    storage: Pick<FunctionHandlerDeps['storage'], 'search' | 'searchQdrant'>
    services: Pick<
        FunctionHandlerDeps['services'],
        | 'openRouter'
        | 'backendSentry'
        | 'contentEmbeddingConcurrency'
        | 'logger'
    >
    aiBillingWorkflow: Pick<
        FunctionHandlerDeps['aiBillingWorkflow'],
        'getContentProcessingBillingContext'
    >
    downloadAnalysisImage: (
        path: string,
    ) => Promise<{ mimeType: string; bytesBase64: string }>
}

export type EmbeddingProcessingIssue = {
    status: 'failed' | 'partial' | 'pending'
    stage: 'embedding_generation' | 'embedding_fanout'
    message: string
    needsBackfill: boolean
    provider?: 'openrouter'
    errorCount?: number
    itemCount?: number
}

export type IndexingContext = {
    deps: FunctionHandlerDeps
    row: ContentEntityRow
    contentRow: Record<string, unknown>
    effectiveType: string
    effectiveUserId: string | null
    processingUserId?: string | null
    force: boolean
    processingRequestId?: string
    preserveStaleSelectorRowsRequested: boolean
    skipEmbedding: boolean
    skipEmbeddingsRequested: boolean
    supportsEmbeddings: boolean
}

export type IndexingHandlerResult = {
    ftsUpdated: boolean
    embeddingUpdated: boolean
    message?: string
    embeddingIssue?: EmbeddingProcessingIssue
}

export type IndexingHandler = (
    context: IndexingContext,
) => Promise<IndexingHandlerResult>
