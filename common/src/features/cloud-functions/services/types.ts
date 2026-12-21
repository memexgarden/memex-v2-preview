import type {
    FetchFaviconInput,
    FetchFaviconOutput,
} from '@app/common/features/favicons/backend/types'
import type {
    SearchNamedEntityFilterOptionsInput,
    SearchNamedEntityFilterOptionsOutput,
} from '@app/common/features/named-entities/types'
import type {
    FetchTweetInput,
    FetchTweetOutput,
} from '@app/common/features/twitter/backend/types'
import type {
    AnalyzeImageContentInput,
    AnalyzeImageContentOutput,
    FetchImageProxyInput,
    FetchImageProxyOutput,
    PrepareImageUploadInput,
    PrepareImageUploadOutput,
} from '@app/common/features/images/functions/types'
import type {
    SaveLinkedInPostInput,
    SaveLinkedInPostOutput,
} from '@app/common/features/linkedIn/backend/types'
import type {
    LegacyMigrationPreflight,
    SelfServeMigrationConflict,
    SelfServeMigrationStatus,
} from '@app/common/features/user-data-migration/types'
import type {
    GetAvailableTagNamesOutput,
    GetAgentReferenceContextInput,
    GetAgentReferenceContextOutput,
    GetContentEntitiesInput,
    GetContentEntitiesOutput,
    GetContentReferencesInput,
    GetContentReferencesOutput,
    GetPdfSearchSnippetsInput,
    GetPdfSearchSnippetsOutput,
    GetPdfViewerSourceInput,
    GetPdfViewerSourceOutput,
    PreparePdfSourceUploadInput,
    PreparePdfSourceUploadOutput,
    SaveContentBatchInput,
    SaveContentBatchOutput,
    SaveContentFunctionInput,
    SaveContentFunctionOutput,
    SaveContentInput,
    SaveContentOutput,
    SaveContentProvider,
    SaveContentReceiptOutput,
    SaveContentByUrlInput,
    SaveContentByUrlOutput,
    AddNoteToContentInput,
    AddNoteToContentOutput,
    DeleteContentEntityInput,
    DeleteContentEntityOutput,
    PatchContentEntityMetadataInput,
    PatchContentEntityMetadataOutput,
    SaveUserLibraryEntryInput,
    SaveUserLibraryEntryOutput,
    SetAnnotationPrivateInput,
    SetAnnotationPrivateOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FetchTranscriptInput,
    FetchTranscriptOutput,
} from '@app/common/features/youtube/types'
import type {
    AnnotationEntity,
    ContentEntityReference,
    ContentReferences,
    ContentEntity,
    PersistedContentEntityType,
    SearchResultNotePresenceByContentEntityId,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { PublicSharedAccessInput } from '@app/common/features/sharing/types'
import type {
    ResolveTwitterBotDashboardViewerInput,
    ResolveTwitterBotDashboardViewerOutput,
} from '@app/common/features/twitter-bot/dashboard-viewer-types'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type {
    AgentCreateUserInput,
    AgentCreateUserOutput,
    AvailablePlansOutput,
    CheckoutInput,
    CheckoutOutput,
    OpenCheckoutLinkInput,
    OpenCheckoutLinkOutput,
    CurrentBillingSummary,
    RestoreIOSPurchaseOutput,
    SyncMobilePurchaseOutput,
} from '@app/common/features/entitlements/types'
import type {
    GetUserProfilesByIdsInput,
    GetUserProfilesByIdsOutput,
    GetCurrentUserSettingsInput,
    GetCurrentUserSettingsOutput,
    SyncXProfileInput,
    SyncXProfileOutput,
    UnlinkXProfileInput,
    UnlinkXProfileOutput,
    UpdateUserProfileInput,
    UpdateUserProfileOutput,
    UploadUserAvatarInput,
    UploadUserAvatarOutput,
    UploadUserBannerInput,
    UploadUserBannerOutput,
} from '@app/common/features/users/cloud-functions/types'
import type { UserSettings } from '@app/common/features/users/types'
import type {
    CompleteOnboardingInput,
    CompleteOnboardingOutput,
} from '@app/common/features/onboarding/cloud-functions/types'
import type {
    AIChatNonStreamingOptions,
    OpenRouterMessage,
    OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type {
    CreateAutoTaggingRuleInput,
    CreateAutoTaggingRuleOutput,
    EnqueueAutoTaggingBackfillInput,
    EnqueueAutoTaggingBackfillOutput,
    GetAutoTaggingBackfillEstimateInput,
    GetAutoTaggingBackfillEstimateOutput,
    ListAutoTaggingRulesInput,
    ListAutoTaggingRulesOutput,
    ListAutoTaggingBackfillQueueInput,
    ListAutoTaggingBackfillQueueOutput,
    SweepAutoTaggingBackfillInput,
    SweepAutoTaggingBackfillOutput,
} from '@app/common/features/auto-tagging/types'
import type {
    ClaimSharedResourceInviteInput,
    ClaimSharedResourceInviteOutput,
    CreateSharedLibraryEntryInviteInput,
    CreateSharedLibraryEntryInviteOutput,
    EnsureSharedLibraryEntryLinkInput,
    EnsureSharedLibraryEntryLinkOutput,
    CreateSharedSearchScopeInput,
    CreateSharedSearchScopeOutput,
    DeleteSharedResourceGrantInput,
    DeleteSharedResourceGrantOutput,
    DeleteSharedLibraryEntryLinkInput,
    DeleteSharedLibraryEntryLinkOutput,
    DeleteSharedSearchLinkInput,
    DeleteSharedSearchLinkOutput,
    DeleteVisitedSharedSearchLinkInput,
    DeleteVisitedSharedSearchLinkOutput,
    UpdateSharedSearchLinkMetadataInput,
    UpdateSharedSearchLinkMetadataOutput,
    UpdateVisitedSharedSearchLinkAliasInput,
    UpdateVisitedSharedSearchLinkAliasOutput,
    ExecuteSharedSearchInput,
    ExecuteSharedSearchOutput,
    GetSharedResourceInput,
    GetSharedResourceOutput,
    GetSharedSearchScopeInput,
    GetSharedSearchScopeOutput,
    ListSharedLibraryEntryLinksInput,
    ListSharedLibraryEntryLinksOutput,
    ListSharedNoteSourcesForContentInput,
    ListSharedNoteSourcesForContentOutput,
    ListSharedResourceGrantsInput,
    ListSharedResourceGrantsOutput,
    ListSharedSearchLinksInput,
    ListSharedSearchLinksOutput,
    ListVisitedSharedSearchLinksInput,
    ListVisitedSharedSearchLinksOutput,
    ResolveSharedInviteInput,
    ResolveSharedInviteOutput,
    UpdateSharedLibraryEntryLinkMetadataInput,
    UpdateSharedLibraryEntryLinkMetadataOutput,
    UpdateSharedLibraryEntryLinkPermissionInput,
    UpdateSharedLibraryEntryLinkPermissionOutput,
} from '@app/common/features/sharing/types'
import type {
    AddContentToViewInput,
    AddContentToViewOutput,
    CreateViewInput,
    CreateViewOutput,
    DeleteViewInput,
    DeleteViewOutput,
    DeleteSharedViewLinkInput,
    DeleteSharedViewLinkOutput,
    ExecuteViewSearchInput,
    ExecuteViewSearchOutput,
    GetViewInput,
    GetViewOutput,
    JoinViewInput,
    JoinViewOutput,
    ListViewsInput,
    ListViewsOutput,
    RemoveContentFromViewInput,
    RemoveContentFromViewOutput,
    ShareViewInput,
    ShareViewOutput,
    UpdateViewInput,
    UpdateViewOutput,
} from '@app/common/features/views/types'
import type {
    EnrichKindleClippingsBooksInput,
    EnrichKindleClippingsBooksOutput,
} from '@app/common/features/kindle-clippings/types'
import type { ViewExpression } from '@app/common/features/views/types'
import type {
    SearchDateBasis,
    SearchQueryTextMatchMode,
    SearchServerTiming,
} from '@app/common/features/search/types'
import type {
    EmbeddingFailureReason,
    SearchPaginationWarning,
    SearchQualityWarning,
    SearchRewriteStatus,
    SearchRewriteWarning,
} from '@app/common/features/search/search-warnings'

export type * from '@app/common/features/search/search-warnings'

export type SearchContentInput = PublicSharedAccessInput & {
    query?: string
    /** When false, treat query text literally without parsing #tag, site:, or @handle operators. */
    parseQueryOperators?: boolean
    siteDomains?: string[]
    searchSessionId?: string
    /**
     * Client-generated UUID of this search action. Links the client's
     * performance record to the server's query event.
     */
    searchRequestId?: string
    /**
     * The request pages or filters a query that was just searched. The
     * server may answer it from that search's stored result list.
     */
    reuseSearchSession?: boolean
    rewriteQuery?: boolean
    forceFullQueryProcessing?: boolean
    debugSearchRetrieval?: boolean
    raw?: boolean
    responseMode?: SearchContentResponseMode
    searchMode?: 'lexical' | 'hybrid'
    enableExperimentalCoverageRanking?: boolean
    enableRerank?: boolean
    rerankWindow?: number
    includeFields?: string[]
    excludeFields?: string[]
    tagName?: string
    tagId?: string
    tag?: string
    tag_ids?: string[]
    tagMatchStrategy?: 'AND' | 'OR'
    dateFrom?: string
    dateTo?: string
    contentTypes?: PersistedContentEntityType[]
    contentEntityIds?: string[]
    namedEntityIds?: string[]
    viewIds?: string[]
    scopeExpression?: ViewExpression
    includeUserLibrary?: boolean
    timeRange?: { start?: number; end?: number }
    dateBasis?: SearchDateBasis
    sortBy?: 'date-asc' | 'date-desc'
    offset?: number
    limit?: number
    relevanceThreshold?: number
    includeNotes?: SearchIncludeNotesOption
    includeChunkContext?: boolean
    twitterBotDashboardTid?: string
    demoSlug?: string
}

export type SearchRankingDebug = {
    namedEntityEvidence?: import('../../named-entities/search-evidence').NamedEntitySearchEvidence[]
    namedEntityScore?: number
    namedEntityContribution?: number
    ftsScore: number
    preLengthNormalizedFtsScore: number
    ftsLengthNormalizationFactor: number
    searchableUnitCount: number
    vectorScore: number
    ftsMatchCount: number
    combinedRrfScore: number
    normalizedFtsScore: number
    normalizedVectorScore: number
    exactPhraseMatchCount: number
    exactPhraseWeight: number
    exactAnchorMatchCount: number
    exactAnchorWeight: number
    semanticAnchorMatchCount: number
    semanticAnchorWeight: number
    socialIdentityMatchCount: number
    socialIdentityScore: number
    weightedAnchorEvidence: number
    hasAnchorEvidence: number
    finalOrderingMode: string
    finalOrderingKey: Array<number | string | boolean | null>
}

export type SearchRetrievalDebugResultScore = {
    resultId: string
    contentId: string | null
    ftsScore: number
    vectorScore: number
    ranking?: SearchRankingDebug
}

export type SemanticAnchorEligibilityReason =
    | 'memory_query'
    | 'explicit_relation'
    | 'high_confidence_multi_concept'
    | 'none'

export type SemanticAnchorEligibilityMode =
    | 'all'
    | 'explicit_relation_and_memory_only'
    | 'retrieval_confidence'

export type SearchRetrievalDebug = {
    backend?: 'postgres' | 'qdrant'
    namedEntityResolution?: {
        version: string
        requestedMentions: number
        resolvedEntities: number
        unresolvedMentions: number
        durationMs: number
    }
    plannedSearch: boolean
    retrievalMode: 'hybrid' | 'lexical'
    usedDirectRpc: boolean
    fallbackReason?: 'semantic_embedding_unavailable' | 'statement_timeout'
    compiledSearchPlan?: {
        lexicalQueryText: string
        lexicalQueryTextMatchMode: SearchQueryTextMatchMode
        semanticQueryText?: string
        plannerApplied: boolean
    }
    semanticEmbedding: {
        requested: boolean
        generated: boolean
        durationMs?: number
        failureReason?: 'missing_semantic_query' | EmbeddingFailureReason
    }
    semanticAnchorEmbeddings?: {
        requested: boolean
        generated: boolean
        count: number
        texts: string[]
        durationMs?: number
        failureReason?: EmbeddingFailureReason
    }
    semanticAnchorEligibility?: {
        eligible: boolean
        reason: SemanticAnchorEligibilityReason
        candidateCount: number
        mode: SemanticAnchorEligibilityMode
        version: string
        suppressedReason?: 'high_confidence_multi_concept'
    }
    semanticAnchorRetrievalConfidence?: {
        version: string
        maximumWeakTopWeightedAnchorEvidence: number
        decisionReason:
            | 'strong_top_anchor_evidence'
            | 'weak_top_anchor_evidence'
            | 'missing_ranking_evidence'
            | 'no_results'
        outcome:
            | 'not_escalated'
            | 'escalated'
            | 'anchor_generation_failed'
            | 'anchor_retrieval_failed'
        firstPass: {
            resultCount: number
            topWeightedAnchorEvidence?: number
            topExactAnchorWeight?: number
            topExactPhraseWeight?: number
            topNormalizedFtsScore?: number
            durationMs?: number
        }
        escalation?: {
            embeddingDurationMs?: number
            retrievalDurationMs?: number
        }
    }
    parentChildGrouping?: {
        mode: 'disabled' | 'shadow' | 'enabled'
        version: string
        evidenceBearingResultCount: number
        annotationEvidenceResultCount: number
        linkedPairCount: number
        evidenceComparedPairCount: number
        candidatePairCount: number
        pairs: Array<{
            annotationResultId: string
            parentResultId: string
            keptResultId: string
            suppressedResultId?: string
        }>
    }
    lexicalTermCoverageBoost?: {
        source?: 'post_retrieval' | 'sql_pre_pagination'
        queryTerms: string[]
        applied: boolean
        preservedTopResultId?: string
        results: Array<{
            resultId: string
            beforeRank: number
            afterRank: number
            coveredTerms: string[]
            coverage: number
            documentCoverage?: number
            matchedEvidenceCoverage?: number
            adjustedRankScore: number
        }>
    }
    annotationSiblingSpecificityBoost?: {
        applied: boolean
        groups: Array<{
            parentContentIds: string[]
            beforeResultIds: string[]
            afterResultIds: string[]
        }>
    }
    timings?: {
        embeddingStrategy?:
            | 'separate_parallel'
            | 'combined_batch'
            | 'query_only'
            | 'retrieval_first_escalation'
        basePreparationMs?: number
        rewritePreparationMs?: number
        deterministicPlanningMs?: number
        requestPreparationMs?: number
        embeddingPreparationMs?: number
        retrievalMs?: number
        resultHydrationMs?: number
        executionMs?: number
        rewriteGateFirstPassMs?: number
        rewriteGateEscalationPreparationMs?: number
        rewriteGateEscalationExecutionMs?: number
        postRetrievalRankingMs?: number
        pageHydrationMs?: number
        rerankMs?: number
        chunkContextMs?: number
        relatedEntityHydrationMs?: number
        responseAssemblyMs?: number
        pageReadyMs?: number
        sessionPersistenceMs?: number
        totalMs?: number
    }
    searchRewrite?: {
        status: SearchRewriteStatus
        warning?: SearchRewriteWarning
        originalQuery: string
        failureReason?: string
        decision?: {
            mode: 'always' | 'shadow' | 'selective'
            version: string
            classification: 'skip' | 'rewrite' | 'uncertain'
            reason: string
            effectiveAction: 'rewrite' | 'skip'
            explicitOverride?: boolean
            cacheHitPreventedSkip?: boolean
            retrievalFirst?: boolean
        }
        cache?: {
            status: 'hit' | 'miss' | 'read_failed' | 'write_failed'
            key: string
            expiresAt?: string
        }
        timings?: {
            cacheReadMs?: number
            providerMs?: number
            rewriteMs?: number
            classificationMs?: number
            cacheWriteMs?: number
            normalizationMs?: number
            totalMs: number
        }
        llmRewriteResult?: unknown
        normalizedRewriteResult?: unknown
        heuristicRewriteResult?: unknown
        jevClassification?: {
            model: string
            source?: 'openrouter' | 'typesafe'
            probabilities: {
                queryIntent: Record<string, number>
                platform: Record<string, number>
                mediaKind: Record<string, number>
                contentTypes: Record<string, number>
            }
        }
        versions: Record<string, string | number>
    }
    uncertainRewriteRetrievalConfidence?: {
        version: string
        minimumStrongTermCoverage: number
        minimumStrongNormalizedFtsScore: number
        minimumStrongNormalizedVectorScore: number
        minimumCrossChannelFtsScore: number
        minimumCrossChannelVectorScore: number
        decisionReason:
            | 'strong_term_coverage'
            | 'strong_cross_channel_agreement'
            | 'weak_term_coverage'
            | 'weak_lexical_evidence'
            | 'weak_semantic_evidence'
            | 'missing_ranking_evidence'
            | 'no_results'
        outcome: 'not_escalated' | 'escalated' | 'rewrite_failed'
        firstPass: {
            resultCount: number
            queryTermCount: number
            topCoveredTermCount?: number
            topTermCoverage?: number
            topNormalizedFtsScore?: number
            topNormalizedVectorScore?: number
        }
    }
    executedQuery: {
        text?: string
        matchMode: SearchQueryTextMatchMode
        hasQueryEmbedding: boolean
        strictIntentApplied: boolean
    }
    resultScores: SearchRetrievalDebugResultScore[]
}

export type SearchContentMeta = {
    offset: number
    limit: number
    returnedCount: number
    hasMore?: boolean
    nextOffset?: number
    nextLibraryBrowseCursor?: string
    searchSessionId?: string
    searchSessionExpiresAt?: string
    searchSessionReused?: boolean
    searchQueryEventId?: string
    baseResultIds?: string[]
    searchRewriteStatus?: SearchRewriteStatus
    searchRewriteWarning?: SearchRewriteWarning
    searchQualityWarning?: SearchQualityWarning
    searchPaginationWarning?: SearchPaginationWarning
    rerankApplied: boolean
    usageMicrosCharged: number
    remainingUsageBalance?: {
        usageBalancePaygMicros: number
        usageBalanceSubscriptionMicros: number
        total: number
    }
    retrievalDebug?: SearchRetrievalDebug
    /** Included when stream-search records server timings. */
    serverTiming?: SearchServerTiming
}

export type CloudFunctionErrorCode =
    | 'INSUFFICIENT_CREDITS'
    | 'SAVE_CONTENT_INSUFFICIENT_CREDITS'
    | 'ENTITLEMENTS_UNAVAILABLE'

export type SearchContentRawOutput = {
    results: SearchResultEntity[]
    extraEntities: ContentEntity[]
    referencesByResultId: ReferencesByResultId
    referencedEntities: ContentEntity[]
    referencedTags: TagEntity[]
    chunkContextsByResultId: SearchChunkContextsByResultId
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId
    meta: SearchContentMeta
    rerankQualityDegraded?: boolean
    error?: string
    errorCode?: CloudFunctionErrorCode
    upgradeOptions?: AvailablePlansOutput
}

export type SearchContentLlmReadyMedia = {
    type: string
    imageDescription?: string
    transcriptChunks?: string[]
    assetUrls?: string[]
}

export type SearchContentLlmReadyReference = {
    contentEntityId: string
    type: string
    url: string
    createdAt: string | null
    title?: string
    text: string
    media?: SearchContentLlmReadyMedia[]
    references?: Record<string, SearchContentLlmReadyReference>
}

export type SearchContentLlmReadyNote = {
    type: 'annotation'
    url: string
    createdAt: string | null
    title?: string
    text: string
    media?: SearchContentLlmReadyMedia[]
    references?: Record<string, SearchContentLlmReadyReference>
}

export type SearchContentLlmReadyResult = {
    contentEntityId: string
    type: string
    url: string
    createdAt: string | null
    title?: string
    text: string
    media?: SearchContentLlmReadyMedia[]
    references?: Record<string, SearchContentLlmReadyReference>
    user_notes?: SearchContentLlmReadyNote[]
}

export type SearchContentResponseMode = 'full' | 'compact' | 'lightweight'

export type SearchContentLightweightContext = {
    title?: string
    subtitle?: string
    authors?: string[]
    publisher?: string
    categories?: string[]
    description?: string
    summary?: string
    excerpt?: string
    author?: string
    authorHandle?: string
    channel?: string
    headline?: string
    quote?: string
    subreddit?: string
    narrators?: string[]
    sourcePlatform?: string
    mediaDescriptions?: string[]
}

/**
 * A search discovery card. `url` and `contentEntityId` are transport metadata
 * for clients to open or select a result; callers must keep them out of model
 * context unless the task explicitly requires them.
 */
export type SearchContentLightweightResult = {
    contentEntityId: string
    type: string
    url: string | null
    context: SearchContentLightweightContext
    backlinks?: string[]
}

export type SearchContentLightweightOutput = {
    results: SearchContentLightweightResult[]
    meta: SearchContentMeta
    error?: string
    errorCode?: CloudFunctionErrorCode
    upgradeOptions?: AvailablePlansOutput
}

export type SearchContentLlmReadyOutput = {
    results: SearchContentLlmReadyResult[]
    meta: SearchContentMeta
    error?: string
    errorCode?: CloudFunctionErrorCode
    upgradeOptions?: AvailablePlansOutput
}

export type SearchContentOutput =
    | SearchContentRawOutput
    | SearchContentLlmReadyOutput
    | SearchContentLightweightOutput

export type SearchChunkContextsByResultId = Record<
    string,
    SearchChunkContext | undefined
>

export type SearchChunkContext = {
    matchedSourceContentId: string
    chunks: SearchChunkContextEntry[]
}

export type SearchChunkMatchContext = SearchChunkContext & {
    namedEntityEvidence?: import('../../named-entities/search-evidence').NamedEntitySearchEvidence[]
    evidenceScore?: number
    contributionScore?: number
}

export type SearchChunkContextEntry = {
    id: string
    index: number
    type: string
    text: string
    metadata: CommonJson
}

export type SearchChunkMatchContextsByResultId = Record<
    string,
    SearchChunkMatchContext[] | undefined
>

export type ReferencesByResultId = Record<
    string,
    {
        contentEntityIds: Array<ContentEntityReference | ContentEntity['id']>
        tagIds: string[]
    }
>

export type SearchIncludeNotesOption =
    | boolean
    | {
          personal?: boolean
          social?: boolean
          excludePrivate?: boolean
      }

export type SearchResultReferencedEntity = ContentEntity & {
    metadata: Record<string, unknown>
    references?: SearchResultReferencedEntity[]
}

export type SearchResultAnnotation = AnnotationEntity & {
    resolvedReferences: SearchResultReferencedEntity[]
    references?: SearchResultReferencedEntity[]
}

export type SearchResultEntity = ContentEntity & {
    annotations?: SearchResultAnnotation[]
    references?: SearchResultReferencedEntity[]
    groupedParentResultId?: string
    searchChunkContext?: SearchChunkContext
    searchChunkMatches?: SearchChunkMatchContext[]
    relevanceScore?: 1 | 2 | 3 | 4 | 5
    relevanceExplanation?: string
}

export type SearchStreamEvent =
    | {
          type: 'results'
          results: SearchResultEntity[]
          /** The same response will supply tag labels and related card content. */
          browseDetailsFollow?: true
          referencesByResultId?: ReferencesByResultId
          referencedEntities?: ContentEntity[]
          referencedTags?: TagEntity[]
          chunkContextsByResultId?: SearchChunkContextsByResultId
          chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
          meta: Pick<
              SearchContentMeta,
              | 'offset'
              | 'limit'
              | 'returnedCount'
              | 'hasMore'
              | 'nextOffset'
              | 'nextLibraryBrowseCursor'
              | 'searchSessionId'
              | 'searchSessionExpiresAt'
              | 'searchSessionReused'
              | 'searchRewriteStatus'
              | 'searchRewriteWarning'
              | 'searchQualityWarning'
              | 'searchPaginationWarning'
          >
      }
    | {
          type: 'browse_tags'
          tags: TagEntity[]
      }
    | {
          type: 'browse_references'
          referencedEntities: ContentEntity[]
          referencesByResultId: NonNullable<
              ContentReferences['referencesByContentEntityId']
          >
      }
    | {
          type: 'browse_note_presence'
          notePresence: SearchResultNotePresenceByContentEntityId
      }
    | {
          type: 'browse_detail_error'
          detail: 'tags' | 'references' | 'note_presence'
      }
    | {
          type: 'chunk_contexts'
          chunkContextsByResultId?: SearchChunkContextsByResultId
          chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
          meta?: Pick<SearchContentMeta, 'offset' | 'limit'>
      }
    | {
          type: 'complete'
          meta: SearchContentMeta
      }

export type IndexContentInput = {
    content_entity_id?: string
    entity_id?: string
    type?: string
    force?: boolean
    user_id?: string
    processing_request_id?: string
    wait_for_indexing_fanout?: boolean
    cleanup_on_failure?: boolean
    skipEmbeddings?: boolean
    skip_embeddings?: boolean
}

export type IndexContentOutput = {
    success: boolean
    message?: string
    ftsUpdated?: boolean
    embeddingUpdated?: boolean
    embeddingIssue?: {
        status: 'failed' | 'partial' | 'pending'
        stage: 'embedding_generation' | 'embedding_fanout'
        message: string
        needsBackfill: boolean
        provider?: 'openrouter'
        errorCount?: number
        itemCount?: number
    }
}

export type EnrichContentInput = {
    entity_id?: string
    type?: string
    reason?: string
    waitForEnrichment?: boolean
    waitForIndexing?: boolean
    deferIndexing?: boolean
    skipMediaTranscription?: boolean
    skipBilling?: boolean
    provider?: SaveContentProvider
    processingRequestId?: string
    takeId?: string
}

export type EnrichContentOutput = {
    success: boolean
    updated: boolean
    message?: string
    entity?: ContentEntity
}

export type CloudFunctionName = keyof CloudFunctionMap
export type CloudFunctionRequestHeaders = Record<string, string>
export type CloudFunctionRequestHeadersProvider = () =>
    | CloudFunctionRequestHeaders
    | undefined

export interface CloudFunctionMap {
    'fetch-tweet': { input: FetchTweetInput; output: FetchTweetOutput }
    'fetch-favicon': { input: FetchFaviconInput; output: FetchFaviconOutput }
    'fetch-youtube-transcript': {
        input: FetchTranscriptInput
        output: FetchTranscriptOutput
    }
    'save-content-entity': {
        input: SaveContentFunctionInput
        output:
            | SaveContentOutput
            | SaveContentBatchOutput
            | SaveContentReceiptOutput
    }
    'save-content-by-url': {
        input: SaveContentByUrlInput
        output: SaveContentByUrlOutput
    }
    'add-note-to-content': {
        input: AddNoteToContentInput
        output: AddNoteToContentOutput
    }
    'delete-content-entity': {
        input: DeleteContentEntityInput
        output: DeleteContentEntityOutput
    }
    'save-user-library-entry': {
        input: SaveUserLibraryEntryInput
        output: SaveUserLibraryEntryOutput
    }
    'set-annotation-private': {
        input: SetAnnotationPrivateInput
        output: SetAnnotationPrivateOutput
    }
    'patch-content-entity-metadata': {
        input: PatchContentEntityMetadataInput
        output: PatchContentEntityMetadataOutput
    }
    'prepare-pdf-source-upload': {
        input: PreparePdfSourceUploadInput
        output: PreparePdfSourceUploadOutput
    }
    'get-pdf-search-snippets': {
        input: GetPdfSearchSnippetsInput
        output: GetPdfSearchSnippetsOutput
    }
    'get-content-entities': {
        input: GetContentEntitiesInput
        output: GetContentEntitiesOutput
    }
    'get-agent-reference-context': {
        input: GetAgentReferenceContextInput
        output: GetAgentReferenceContextOutput
    }
    'get-references-for-content-id': {
        input: GetContentReferencesInput
        output: GetContentReferencesOutput
    }
    'get-referenced-content-for-content-id': {
        input: GetContentReferencesInput
        output: GetContentReferencesOutput
    }
    'get-user-profiles-by-ids': {
        input: GetUserProfilesByIdsInput
        output: GetUserProfilesByIdsOutput
    }
    'get-current-user-settings': {
        input: GetCurrentUserSettingsInput
        output: GetCurrentUserSettingsOutput
    }
    'update-user-profile': {
        input: UpdateUserProfileInput
        output: UpdateUserProfileOutput
    }
    'sync-x-profile': {
        input: SyncXProfileInput
        output: SyncXProfileOutput
    }
    'unlink-x-profile': {
        input: UnlinkXProfileInput
        output: UnlinkXProfileOutput
    }
    'upload-user-avatar': {
        input: UploadUserAvatarInput
        output: UploadUserAvatarOutput
    }
    'upload-user-banner': {
        input: UploadUserBannerInput
        output: UploadUserBannerOutput
    }
    'get-pdf-viewer-source': {
        input: GetPdfViewerSourceInput
        output: GetPdfViewerSourceOutput
    }
    'create-shared-search-scope': {
        input: CreateSharedSearchScopeInput
        output: CreateSharedSearchScopeOutput
    }
    'ensure-shared-library-entry-link': {
        input: EnsureSharedLibraryEntryLinkInput
        output: EnsureSharedLibraryEntryLinkOutput
    }
    'claim-shared-resource-invite': {
        input: ClaimSharedResourceInviteInput
        output: ClaimSharedResourceInviteOutput
    }
    'create-shared-library-entry-invite': {
        input: CreateSharedLibraryEntryInviteInput
        output: CreateSharedLibraryEntryInviteOutput
    }
    'resolve-shared-invite': {
        input: ResolveSharedInviteInput
        output: ResolveSharedInviteOutput
    }
    'execute-shared-search': {
        input: ExecuteSharedSearchInput
        output: ExecuteSharedSearchOutput
    }
    'get-shared-resource': {
        input: GetSharedResourceInput
        output: GetSharedResourceOutput
    }
    'get-shared-search-scope': {
        input: GetSharedSearchScopeInput
        output: GetSharedSearchScopeOutput
    }
    'list-shared-search-links': {
        input: ListSharedSearchLinksInput
        output: ListSharedSearchLinksOutput
    }
    'list-shared-library-entry-links': {
        input: ListSharedLibraryEntryLinksInput
        output: ListSharedLibraryEntryLinksOutput
    }
    'list-shared-note-sources-for-content': {
        input: ListSharedNoteSourcesForContentInput
        output: ListSharedNoteSourcesForContentOutput
    }
    'list-shared-resource-grants': {
        input: ListSharedResourceGrantsInput
        output: ListSharedResourceGrantsOutput
    }
    'update-shared-library-entry-link-permission': {
        input: UpdateSharedLibraryEntryLinkPermissionInput
        output: UpdateSharedLibraryEntryLinkPermissionOutput
    }
    'delete-shared-resource-grant': {
        input: DeleteSharedResourceGrantInput
        output: DeleteSharedResourceGrantOutput
    }
    'list-visited-shared-search-links': {
        input: ListVisitedSharedSearchLinksInput
        output: ListVisitedSharedSearchLinksOutput
    }
    'delete-shared-search-link': {
        input: DeleteSharedSearchLinkInput
        output: DeleteSharedSearchLinkOutput
    }
    'delete-shared-library-entry-link': {
        input: DeleteSharedLibraryEntryLinkInput
        output: DeleteSharedLibraryEntryLinkOutput
    }
    'update-shared-search-link-metadata': {
        input: UpdateSharedSearchLinkMetadataInput
        output: UpdateSharedSearchLinkMetadataOutput
    }
    'update-shared-library-entry-link-metadata': {
        input: UpdateSharedLibraryEntryLinkMetadataInput
        output: UpdateSharedLibraryEntryLinkMetadataOutput
    }
    'delete-visited-shared-search-link': {
        input: DeleteVisitedSharedSearchLinkInput
        output: DeleteVisitedSharedSearchLinkOutput
    }
    'update-visited-shared-search-link-alias': {
        input: UpdateVisitedSharedSearchLinkAliasInput
        output: UpdateVisitedSharedSearchLinkAliasOutput
    }
    'create-view': {
        input: CreateViewInput
        output: CreateViewOutput
    }
    'update-view': {
        input: UpdateViewInput
        output: UpdateViewOutput
    }
    'delete-view': {
        input: DeleteViewInput
        output: DeleteViewOutput
    }
    'get-view': {
        input: GetViewInput
        output: GetViewOutput
    }
    'join-view': {
        input: JoinViewInput
        output: JoinViewOutput
    }
    'list-views': {
        input: ListViewsInput
        output: ListViewsOutput
    }
    'share-view': {
        input: ShareViewInput
        output: ShareViewOutput
    }
    'delete-shared-view-link': {
        input: DeleteSharedViewLinkInput
        output: DeleteSharedViewLinkOutput
    }
    'execute-view-search': {
        input: ExecuteViewSearchInput
        output: ExecuteViewSearchOutput
    }
    'add-content-to-view': {
        input: AddContentToViewInput
        output: AddContentToViewOutput
    }
    'remove-content-from-view': {
        input: RemoveContentFromViewInput
        output: RemoveContentFromViewOutput
    }
    'index-content': {
        input: IndexContentInput
        output: IndexContentOutput
    }
    'enrich-content': {
        input: EnrichContentInput
        output: EnrichContentOutput
    }
    'list-auto-tagging-rules': {
        input: ListAutoTaggingRulesInput
        output: ListAutoTaggingRulesOutput
    }
    'create-auto-tagging-rule': {
        input: CreateAutoTaggingRuleInput
        output: CreateAutoTaggingRuleOutput
    }
    'get-auto-tagging-backfill-estimate': {
        input: GetAutoTaggingBackfillEstimateInput
        output: GetAutoTaggingBackfillEstimateOutput
    }
    'enqueue-auto-tagging-backfill': {
        input: EnqueueAutoTaggingBackfillInput
        output: EnqueueAutoTaggingBackfillOutput
    }
    'list-auto-tagging-backfill-queue': {
        input: ListAutoTaggingBackfillQueueInput
        output: ListAutoTaggingBackfillQueueOutput
    }
    'sweep-auto-tagging-backfill': {
        input: SweepAutoTaggingBackfillInput
        output: SweepAutoTaggingBackfillOutput
    }
    'enrich-kindle-clippings-books': {
        input: EnrichKindleClippingsBooksInput
        output: EnrichKindleClippingsBooksOutput
    }
    'analyze-image-content': {
        input: AnalyzeImageContentInput
        output: AnalyzeImageContentOutput
    }
    'fetch-image-proxy': {
        input: FetchImageProxyInput
        output: FetchImageProxyOutput
    }
    'prepare-image-upload': {
        input: PrepareImageUploadInput
        output: PrepareImageUploadOutput
    }
    checkout: {
        input: CheckoutInput
        output: CheckoutOutput
    }
    'open-checkout-link': {
        input: OpenCheckoutLinkInput
        output: OpenCheckoutLinkOutput
    }
    'agent-create-user': {
        input: AgentCreateUserInput
        output: AgentCreateUserOutput
    }
    'get-available-plans': {
        input: Record<string, never>
        output: AvailablePlansOutput
    }
    'get-current-billing-summary': {
        input: Record<string, never>
        output: CurrentBillingSummary
    }
    'create-billing-portal': {
        input: Record<string, never>
        output: { portalUrl: string }
    }
    'get-saved-card': {
        input: Record<string, never>
        output: import('@app/common/features/entitlements/types').GetSavedCardOutput
    }
    'connect-self-hosted-instance': {
        input: import('@app/common/features/memex-services/contracts').ConnectSelfHostedInstanceInput
        output: import('@app/common/features/memex-services/contracts').MemexServicesAccount
    }
    'restore-ios-purchase': {
        input: Record<string, never>
        output: RestoreIOSPurchaseOutput
    }
    'sync-mobile-purchase': {
        input: Record<string, never>
        output: SyncMobilePurchaseOutput
    }
    'get-available-tag-names': {
        input: Record<string, never>
        output: GetAvailableTagNamesOutput
    }
    'search-named-entity-filter-options': {
        input: SearchNamedEntityFilterOptionsInput
        output: SearchNamedEntityFilterOptionsOutput
    }
    'complete-onboarding': {
        input: CompleteOnboardingInput
        output: CompleteOnboardingOutput
    }
    'save-linked-in-post': {
        input: SaveLinkedInPostInput
        output: SaveLinkedInPostOutput
    }
    search: {
        input: SearchContentInput
        output: SearchContentOutput
    }
    'search-content': {
        input: SearchContentInput
        output: SearchContentOutput
    }
    'stream-search': {
        input: SearchContentInput & {
            warmUp?: boolean
            warmConnections?: boolean
        }
        output: SearchStreamEvent
    }
    'resolve-twitter-bot-dashboard-viewer': {
        input: ResolveTwitterBotDashboardViewerInput
        output: ResolveTwitterBotDashboardViewerOutput
    }
    'llm-request-non-streaming-fn': {
        input: {
            messages: OpenRouterMessage[]
            mode?: string
        } & AIChatNonStreamingOptions
        output: string
    }
    'get-model-credit-balance': {
        input: Record<string, never>
        output: {
            balance: import('@app/common/features/entitlements/ai-billing').ModelCreditBalance
        }
    }
    'get-model-credit-activity': {
        input: Record<string, never>
        output: {
            activity: import('@app/common/features/entitlements/ai-billing').ModelCreditActivity
        }
    }
    'set-openrouter-credential': {
        input: { apiKey: string }
        output: {
            credential: import('@app/common/features/entitlements/ai-billing').OpenRouterCredentialStatus
        }
    }
    'delete-openrouter-credential': {
        input: Record<string, never>
        output: {
            credential: import('@app/common/features/entitlements/ai-billing').OpenRouterCredentialStatus
        }
    }
    'get-openrouter-credential-status': {
        input: Record<string, never>
        output: {
            credential: import('@app/common/features/entitlements/ai-billing').OpenRouterCredentialStatus
        }
    }
    'fetch-openrouter-models': {
        input: Record<string, never>
        output: OpenRouterModelSummary[]
    }
    'manage-openrouter-key': {
        input:
            | {
                  action: 'save'
                  openRouterApiKey?: string
              }
            | {
                  action: 'remove'
              }
        output: {
            settings: UserSettings
        }
    }
    'manage-x-sync': {
        input: import('@app/common/features/x-sync/types').ManageXSyncInput
        output: import('@app/common/features/x-sync/types').ManageXSyncOutput
    }
    'manage-x-developer-credentials': {
        input:
            | { action: 'get' }
            | {
                  action: 'save'
                  credentials: import('@app/common/features/twitter/x-developer-credentials').XDeveloperCredentialInput
              }
            | { action: 'remove' }
        output: {
            credential: import('@app/common/features/twitter/x-developer-credentials').XDeveloperCredentialStatus
        }
    }
    'manage-elevenlabs-key': {
        input:
            | { action: 'get' }
            | { action: 'save'; apiKey: string }
            | { action: 'remove' }
        output: {
            credential: import('@app/common/features/transcription/elevenlabs-credentials').ElevenLabsCredentialStatus
        }
    }
    'create-landing-demo-session': {
        input: {
            slug?: string | null
        }
        output: {
            session: AuthSessionPayload
        }
    }
    'claim-twitter-bot-account': {
        input: {
            expectedTwitterHandle?: string | null
        }
        output: {
            claimed: boolean
            twitterUserId?: string | null
            twitterHandle?: string | null
            placeholderUserId?: string | null
            reason?: 'handle-mismatch'
        }
    }
    'migrate-user-data': {
        input: {
            action: 'start' | 'process' | 'status'
            legacyFirebaseUid?: string
            dryRun?: boolean
            maxDocsPerStep?: number
            mode?: 'full' | 'delta'
            cutoffAt?: string
            since?: string
            skipEmbeddings?: boolean
            source?: 'firebase-production' | 'local-source-override'
            sourceOverride?: unknown
        }
        output: {
            completed: boolean
            state?: {
                phase: string
                status: 'not_started' | 'running' | 'complete' | 'failed'
                error?: string
            }
            execution?: {
                status: 'idle' | 'running'
                lockExpiresAt?: string
                lastStartedAt?: string
                lastFinishedAt?: string
            }
            nextSuggestedAction?: string
            userId?: string
        }
    }
    'self-serve-user-data-migration': {
        input:
            | {
                  action: 'preflight'
                  firebaseIdToken: string
              }
            | {
                  action: 'start'
                  firebaseIdToken: string
              }
            | { action: 'status' }
            | { action: 'dismiss' }
        output:
            | {
                  preflight: LegacyMigrationPreflight
              }
            | {
                  status: SelfServeMigrationStatus | null
                  conflict?: SelfServeMigrationConflict
              }
    }
}

export interface CloudFunctionsServiceInterface {
    /** @deprecated Use `callFunction` instead.  */
    call<T = unknown>(
        functionName: string,
        data?: Record<string, unknown>,
        options?: { accessToken?: string; skipJwtCheck?: boolean },
    ): Promise<T>

    /**
     * @deprecated Instead of calling this directly, add typed async iterable methods wrapping `this.call` to this class using the IO types of the cloud functions
     */
    streamCall<ChunkType = unknown, T = unknown>(
        functionName: string,
        data?: Record<string, unknown>,
        options?: {
            signal?: AbortSignal
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<{
        data: Promise<T>
        stream: AsyncIterable<ChunkType>
    }>

    streamJsonCall<ChunkType = unknown, T = unknown>(
        functionName: string,
        data?: Record<string, unknown>,
        options?: {
            signal?: AbortSignal
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<{
        data: Promise<T>
        stream: AsyncIterable<ChunkType>
    }>

    callFunction<Input extends SaveContentFunctionInput>(
        name: 'save-content-entity',
        input: Input,
        options?: {
            captureError?: boolean
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<SaveContentFunctionOutput<Input>>

    callFunction<
        Name extends Exclude<CloudFunctionName, 'save-content-entity'>,
    >(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: {
            captureError?: boolean
            accessToken?: string
            skipJwtCheck?: boolean
        },
    ): Promise<CloudFunctionMap[Name]['output']>

    warmUpFunction?<Name extends CloudFunctionName>(
        name: Name,
        input: CloudFunctionMap[Name]['input'],
        options?: {
            signal?: AbortSignal
            timeoutMs?: number
        },
    ): Promise<void>

    fetchYoutubeTranscript(
        input: FetchTranscriptInput,
    ): Promise<FetchTranscriptOutput>

    /** @deprecated Use `callFunction` instead.  */
    fetchTweet(input: FetchTweetInput): Promise<FetchTweetOutput>
    /** @deprecated Use `callFunction` instead.  */
    fetchFavicon(input: FetchFaviconInput): Promise<FetchFaviconOutput>
    /** @deprecated Use `callFunction` instead.  */
    analyzeImageContent(
        input: AnalyzeImageContentInput,
    ): Promise<AnalyzeImageContentOutput>
    /** @deprecated Use `callFunction` instead.  */
    fetchImageProxy(input: FetchImageProxyInput): Promise<FetchImageProxyOutput>
    /** @deprecated Use `callFunction` instead.  */
    saveLinkedInPost(
        input: SaveLinkedInPostInput,
    ): Promise<SaveLinkedInPostOutput>
}
