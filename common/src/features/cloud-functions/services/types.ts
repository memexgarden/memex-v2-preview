import type { NamedEntitySearchEvidence } from "../../named-entities/types";
import type {
  FetchTweetInput,
  FetchTweetOutput,
} from "@app/common/features/twitter/handlers/types";
import type {
  AnalyzeImageContentInput,
  AnalyzeImageContentOutput,
  FetchImageProxyInput,
  FetchImageProxyOutput,
} from "@app/common/features/images/types";
import type {
  SaveLinkedInPostInput,
  SaveLinkedInPostOutput,
} from "@app/common/features/linkedIn/types";
import type {
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
  SaveContentProvider,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FetchTranscriptInput,
  FetchTranscriptOutput,
} from "@app/common/features/youtube/types";
import type {
  AnnotationEntity,
  ContentEntityReference,
  ContentReferences,
  ContentEntity,
  PersistedContentEntityType,
  SearchResultNotePresenceByContentEntityId,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { PublicSharedAccessInput } from "@app/common/features/sharing/types";
import type { AvailablePlansOutput } from "@app/common/features/entitlements/types";
import type {
  AIChatNonStreamingOptions,
  OpenRouterMessage,
} from "@app/common/features/ai-chat/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { ViewExpression } from "@app/common/features/views/types";
import type {
  SearchDateBasis,
  SearchQueryTextMatchMode,
  SearchServerTiming,
  SearchPaginationWarning,
  SearchQualityWarning,
  SearchRewriteStatus,
  SearchRewriteWarning,
} from "@app/common/features/search/types";
import { cloudFunctionReads } from "../utils/cloud-function-reads";
import type { AccountFunctionMap } from "../utils/account-function-map";
import type { ContentFunctionMap } from "../utils/content-function-map";
import type {
  AnnotationSiblingSpecificityBoostDebug,
  LexicalTermCoverageBoostDebug,
  ParentChildGroupingDebug,
  SearchRetrievalTimings,
  SearchRewriteDebug,
  SemanticAnchorEmbeddingsDebug,
  SemanticAnchorRetrievalConfidence,
  SemanticEmbeddingDebug,
  UncertainRewriteRetrievalConfidence,
} from "../utils/search-retrieval-debug";
import type { SharingFunctionMap } from "../utils/sharing-function-map";

export type {
  EmbeddingFailureReason,
  SearchPaginationWarning,
  SearchQualityWarning,
  SearchRewriteStatus,
  SearchRewriteWarning,
} from "@app/common/features/search/types";

export type SearchContentInput = PublicSharedAccessInput & {
  query?: string;
  /** When false, treat query text literally without parsing #tag, site:, or @handle operators. */
  parseQueryOperators?: boolean;
  siteDomains?: string[];
  searchSessionId?: string;
  /**
   * Client-generated UUID of this search action. Links the client's
   * performance record to the server's query event.
   */
  searchRequestId?: string;
  /**
   * The request pages or filters a query that was just searched. The
   * server may answer it from that search's stored result list.
   */
  reuseSearchSession?: boolean;
  rewriteQuery?: boolean;
  forceFullQueryProcessing?: boolean;
  debugSearchRetrieval?: boolean;
  raw?: boolean;
  responseMode?: SearchContentResponseMode;
  searchMode?: "lexical" | "hybrid";
  enableExperimentalCoverageRanking?: boolean;
  enableRerank?: boolean;
  rerankWindow?: number;
  includeFields?: string[];
  excludeFields?: string[];
  tagName?: string;
  tagId?: string;
  tag?: string;
  tag_ids?: string[];
  tagMatchStrategy?: "AND" | "OR";
  dateFrom?: string;
  dateTo?: string;
  contentTypes?: PersistedContentEntityType[];
  contentEntityIds?: string[];
  namedEntityIds?: string[];
  viewIds?: string[];
  scopeExpression?: ViewExpression;
  includeUserLibrary?: boolean;
  timeRange?: { start?: number; end?: number };
  dateBasis?: SearchDateBasis;
  sortBy?: "date-asc" | "date-desc";
  offset?: number;
  limit?: number;
  relevanceThreshold?: number;
  includeNotes?: SearchIncludeNotesOption;
  includeChunkContext?: boolean;
  twitterBotDashboardTid?: string;
  demoSlug?: string;
};

export type SearchRankingDebug = {
  namedEntityEvidence?: NamedEntitySearchEvidence[];
  namedEntityScore?: number;
  namedEntityContribution?: number;
  ftsScore: number;
  preLengthNormalizedFtsScore: number;
  ftsLengthNormalizationFactor: number;
  searchableUnitCount: number;
  vectorScore: number;
  ftsMatchCount: number;
  combinedRrfScore: number;
  normalizedFtsScore: number;
  normalizedVectorScore: number;
  exactPhraseMatchCount: number;
  exactPhraseWeight: number;
  exactAnchorMatchCount: number;
  exactAnchorWeight: number;
  semanticAnchorMatchCount: number;
  semanticAnchorWeight: number;
  socialIdentityMatchCount: number;
  socialIdentityScore: number;
  weightedAnchorEvidence: number;
  hasAnchorEvidence: number;
  finalOrderingMode: string;
  finalOrderingKey: Array<number | string | boolean | null>;
};

export type SearchRetrievalDebugResultScore = {
  resultId: string;
  contentId: string | null;
  ftsScore: number;
  vectorScore: number;
  ranking?: SearchRankingDebug;
};

export type SemanticAnchorEligibilityReason =
  | "memory_query"
  | "explicit_relation"
  | "high_confidence_multi_concept"
  | "none";

export type SemanticAnchorEligibilityMode =
  "all" | "explicit_relation_and_memory_only" | "retrieval_confidence";

export type SearchRetrievalDebug = {
  backend?: "postgres" | "qdrant";
  namedEntityResolution?: {
    version: string;
    requestedMentions: number;
    resolvedEntities: number;
    unresolvedMentions: number;
    durationMs: number;
  };
  plannedSearch: boolean;
  retrievalMode: "hybrid" | "lexical";
  usedDirectRpc: boolean;
  fallbackReason?: "semantic_embedding_unavailable" | "statement_timeout";
  compiledSearchPlan?: {
    lexicalQueryText: string;
    lexicalQueryTextMatchMode: SearchQueryTextMatchMode;
    semanticQueryText?: string;
    plannerApplied: boolean;
  };
  semanticEmbedding: SemanticEmbeddingDebug;
  semanticAnchorEmbeddings?: SemanticAnchorEmbeddingsDebug;
  semanticAnchorEligibility?: {
    eligible: boolean;
    reason: SemanticAnchorEligibilityReason;
    candidateCount: number;
    mode: SemanticAnchorEligibilityMode;
    version: string;
    suppressedReason?: "high_confidence_multi_concept";
  };
  semanticAnchorRetrievalConfidence?: SemanticAnchorRetrievalConfidence;
  parentChildGrouping?: ParentChildGroupingDebug;
  lexicalTermCoverageBoost?: LexicalTermCoverageBoostDebug;
  annotationSiblingSpecificityBoost?: AnnotationSiblingSpecificityBoostDebug;
  timings?: SearchRetrievalTimings;
  searchRewrite?: SearchRewriteDebug;
  uncertainRewriteRetrievalConfidence?: UncertainRewriteRetrievalConfidence;
  executedQuery: {
    text?: string;
    matchMode: SearchQueryTextMatchMode;
    hasQueryEmbedding: boolean;
    strictIntentApplied: boolean;
  };
  resultScores: SearchRetrievalDebugResultScore[];
};

export type SearchContentMeta = {
  offset: number;
  limit: number;
  returnedCount: number;
  hasMore?: boolean;
  nextOffset?: number;
  nextLibraryBrowseCursor?: string;
  searchSessionId?: string;
  searchSessionExpiresAt?: string;
  searchSessionReused?: boolean;
  searchQueryEventId?: string;
  baseResultIds?: string[];
  /**
   * The returned results that match the query itself. The other results share
   * only its topic. Absent when the results are not ordered by relevance.
   */
  goodMatchResultIds?: string[];
  searchRewriteStatus?: SearchRewriteStatus;
  searchRewriteWarning?: SearchRewriteWarning;
  searchQualityWarning?: SearchQualityWarning;
  searchPaginationWarning?: SearchPaginationWarning;
  rerankApplied: boolean;
  usageMicrosCharged: number;
  remainingUsageBalance?: {
    usageBalancePaygMicros: number;
    usageBalanceSubscriptionMicros: number;
    total: number;
  };
  retrievalDebug?: SearchRetrievalDebug;
  /** Included when stream-search records server timings. */
  serverTiming?: SearchServerTiming;
};

export type CloudFunctionErrorCode =
  | "INSUFFICIENT_CREDITS"
  | "SAVE_CONTENT_INSUFFICIENT_CREDITS"
  | "ENTITLEMENTS_UNAVAILABLE";

export type SearchContentRawOutput = {
  results: SearchResultEntity[];
  extraEntities: ContentEntity[];
  referencesByResultId: ReferencesByResultId;
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  chunkContextsByResultId: SearchChunkContextsByResultId;
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
  meta: SearchContentMeta;
  rerankQualityDegraded?: boolean;
  error?: string;
  errorCode?: CloudFunctionErrorCode;
  upgradeOptions?: AvailablePlansOutput;
};

export type SearchContentLlmReadyMedia = {
  type: string;
  imageDescription?: string;
  transcriptChunks?: string[];
  assetUrls?: string[];
};

export type SearchContentLlmReadyReference = {
  contentEntityId: string;
  type: string;
  url: string;
  createdAt: string | null;
  title?: string;
  text: string;
  media?: SearchContentLlmReadyMedia[];
  references?: Record<string, SearchContentLlmReadyReference>;
};

export type SearchContentLlmReadyNote = {
  type: "annotation";
  url: string;
  createdAt: string | null;
  title?: string;
  text: string;
  media?: SearchContentLlmReadyMedia[];
  references?: Record<string, SearchContentLlmReadyReference>;
};

export type SearchContentLlmReadyResult = {
  contentEntityId: string;
  type: string;
  url: string;
  createdAt: string | null;
  title?: string;
  text: string;
  media?: SearchContentLlmReadyMedia[];
  references?: Record<string, SearchContentLlmReadyReference>;
  user_notes?: SearchContentLlmReadyNote[];
};

export type SearchContentResponseMode = "full" | "compact" | "lightweight";

export type SearchContentLightweightContext = {
  title?: string;
  subtitle?: string;
  authors?: string[];
  publisher?: string;
  categories?: string[];
  description?: string;
  summary?: string;
  excerpt?: string;
  author?: string;
  authorHandle?: string;
  channel?: string;
  headline?: string;
  quote?: string;
  subreddit?: string;
  narrators?: string[];
  sourcePlatform?: string;
  mediaDescriptions?: string[];
};

/**
 * A search discovery card. `url` and `contentEntityId` are transport metadata
 * for clients to open or select a result; callers must keep them out of model
 * context unless the task explicitly requires them.
 */
export type SearchContentLightweightResult = {
  contentEntityId: string;
  type: string;
  url: string | null;
  context: SearchContentLightweightContext;
  backlinks?: string[];
};

export type SearchContentLightweightOutput = {
  results: SearchContentLightweightResult[];
  meta: SearchContentMeta;
  error?: string;
  errorCode?: CloudFunctionErrorCode;
  upgradeOptions?: AvailablePlansOutput;
};

export type SearchContentLlmReadyOutput = {
  results: SearchContentLlmReadyResult[];
  meta: SearchContentMeta;
  error?: string;
  errorCode?: CloudFunctionErrorCode;
  upgradeOptions?: AvailablePlansOutput;
};

export type SearchContentOutput =
  | SearchContentRawOutput
  | SearchContentLlmReadyOutput
  | SearchContentLightweightOutput;

export type SearchChunkContextsByResultId = Record<
  string,
  SearchChunkContext | undefined
>;

export type SearchChunkContext = {
  matchedSourceContentId: string;
  chunks: SearchChunkContextEntry[];
};

export type SearchChunkMatchContext = SearchChunkContext & {
  namedEntityEvidence?: NamedEntitySearchEvidence[];
  evidenceScore?: number;
  contributionScore?: number;
};

export type SearchChunkContextEntry = {
  id: string;
  index: number;
  type: string;
  text: string;
  metadata: CommonJson;
};

export type SearchChunkMatchContextsByResultId = Record<
  string,
  SearchChunkMatchContext[] | undefined
>;

export type ReferencesByResultId = Record<
  string,
  {
    contentEntityIds: Array<ContentEntityReference | ContentEntity["id"]>;
    tagIds: string[];
  }
>;

export type SearchIncludeNotesOption =
  | boolean
  | {
      personal?: boolean;
      social?: boolean;
      excludePrivate?: boolean;
    };

export type SearchResultReferencedEntity = ContentEntity & {
  metadata: Record<string, unknown>;
  references?: SearchResultReferencedEntity[];
};

export type SearchResultAnnotation = AnnotationEntity & {
  resolvedReferences: SearchResultReferencedEntity[];
  references?: SearchResultReferencedEntity[];
};

export type SearchResultEntity = ContentEntity & {
  annotations?: SearchResultAnnotation[];
  references?: SearchResultReferencedEntity[];
  groupedParentResultId?: string;
  searchChunkContext?: SearchChunkContext;
  searchChunkMatches?: SearchChunkMatchContext[];
  relevanceScore?: 1 | 2 | 3 | 4 | 5;
  relevanceExplanation?: string;
};

export type SearchStreamEvent =
  | {
      type: "results";
      results: SearchResultEntity[];
      /** The same response will supply tag labels and related card content. */
      browseDetailsFollow?: true;
      referencesByResultId?: ReferencesByResultId;
      referencedEntities?: ContentEntity[];
      referencedTags?: TagEntity[];
      chunkContextsByResultId?: SearchChunkContextsByResultId;
      chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
      meta: Pick<
        SearchContentMeta,
        | "offset"
        | "limit"
        | "returnedCount"
        | "hasMore"
        | "nextOffset"
        | "nextLibraryBrowseCursor"
        | "searchSessionId"
        | "searchSessionExpiresAt"
        | "searchSessionReused"
        | "goodMatchResultIds"
        | "searchRewriteStatus"
        | "searchRewriteWarning"
        | "searchQualityWarning"
        | "searchPaginationWarning"
      >;
    }
  | {
      type: "browse_tags";
      tags: TagEntity[];
    }
  | {
      type: "browse_references";
      referencedEntities: ContentEntity[];
      referencesByResultId: NonNullable<
        ContentReferences["referencesByContentEntityId"]
      >;
    }
  | {
      type: "browse_note_presence";
      notePresence: SearchResultNotePresenceByContentEntityId;
    }
  | {
      type: "browse_detail_error";
      detail: "tags" | "references" | "note_presence";
    }
  | {
      type: "chunk_contexts";
      chunkContextsByResultId?: SearchChunkContextsByResultId;
      chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
      meta?: Pick<SearchContentMeta, "offset" | "limit">;
    }
  | {
      type: "complete";
      meta: SearchContentMeta;
    };

export type IndexContentInput = {
  content_entity_id?: string;
  entity_id?: string;
  type?: string;
  force?: boolean;
  user_id?: string;
  processing_request_id?: string;
  wait_for_indexing_fanout?: boolean;
  cleanup_on_failure?: boolean;
  skipEmbeddings?: boolean;
  skip_embeddings?: boolean;
  /** The enrichment that started this run already asked for the summary. */
  summary_in_enrichment?: boolean;
};

export type IndexContentOutput = {
  success: boolean;
  message?: string;
  ftsUpdated?: boolean;
  embeddingUpdated?: boolean;
  embeddingIssue?: {
    status: "failed" | "partial" | "pending";
    stage: "embedding_generation" | "embedding_fanout";
    message: string;
    needsBackfill: boolean;
    provider?: "openrouter";
    errorCount?: number;
    itemCount?: number;
  };
};

export type EnrichContentInput = {
  entity_id?: string;
  type?: string;
  reason?: string;
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
  deferIndexing?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  provider?: SaveContentProvider;
  processingRequestId?: string;
  takeId?: string;
};

export type EnrichContentOutput = {
  success: boolean;
  updated: boolean;
  message?: string;
  entity?: ContentEntity;
};

export type CloudFunctionName = keyof CloudFunctionMap;
export type CloudFunctionRequestHeaders = Record<string, string>;
export type CloudFunctionRequestHeadersProvider = () =>
  CloudFunctionRequestHeaders | undefined;

export interface CloudFunctionMap
  extends ContentFunctionMap, SharingFunctionMap, AccountFunctionMap {
  "index-content": {
    input: IndexContentInput;
    output: IndexContentOutput;
  };
  "enrich-content": {
    input: EnrichContentInput;
    output: EnrichContentOutput;
  };
  search: {
    input: SearchContentInput;
    output: SearchContentOutput;
  };
  "search-content": {
    input: SearchContentInput;
    output: SearchContentOutput;
  };
  "stream-search": {
    input: SearchContentInput & {
      warmUp?: boolean;
      warmConnections?: boolean;
    };
    output: SearchStreamEvent;
  };
  "llm-request-non-streaming-fn": {
    input: {
      messages: OpenRouterMessage[];
      mode?: string;
    } & AIChatNonStreamingOptions;
    output: string;
  };
}

export { cloudFunctionReads };

type CloudFunctionRead = (typeof cloudFunctionReads)[number];

type CallOptions = {
  captureError?: boolean;
  accessToken?: string;
  skipJwtCheck?: boolean;
};

export type CloudFunctionCallOptions<
  Name extends CloudFunctionName = CloudFunctionRead,
> = [Name] extends [CloudFunctionRead]
  ? CallOptions & { signal?: AbortSignal }
  : CallOptions & { signal?: never };

export type CloudFunctionStatusInput<Input> = Input &
  Record<Exclude<keyof Input, "action">, never>;

export interface CloudFunctionsServiceInterface {
  /** @deprecated Use `callFunction` instead.  */
  call<T = unknown>(
    functionName: string,
    data?: Record<string, unknown>,
    options?: { accessToken?: string; skipJwtCheck?: boolean },
  ): Promise<T>;

  /**
   * @deprecated Instead of calling this directly, add typed async iterable methods wrapping `this.call` to this class using the IO types of the cloud functions
   */
  streamCall<ChunkType = unknown, T = unknown>(
    functionName: string,
    data?: Record<string, unknown>,
    options?: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ): Promise<{
    data: Promise<T>;
    stream: AsyncIterable<ChunkType>;
  }>;

  streamJsonCall<ChunkType = unknown, T = unknown>(
    functionName: string,
    data?: Record<string, unknown>,
    options?: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ): Promise<{
    data: Promise<T>;
    stream: AsyncIterable<ChunkType>;
  }>;

  callFunction<Input extends SaveContentFunctionInput>(
    name: "save-content-entity",
    input: Input,
    options?: CloudFunctionCallOptions<"save-content-entity">,
  ): Promise<SaveContentFunctionOutput<Input>>;

  callFunction<
    Name extends "manage-x-sync" | "self-serve-user-data-migration",
    Input extends { action: "status" },
  >(
    name: Name,
    input: CloudFunctionStatusInput<Input>,
    options?: CloudFunctionCallOptions,
  ): Promise<CloudFunctionMap[Name]["output"]>;
  callFunction<Name extends Exclude<CloudFunctionName, "save-content-entity">>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: CloudFunctionCallOptions<Name>,
  ): Promise<CloudFunctionMap[Name]["output"]>;

  warmUpFunction?<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<void>;

  fetchYoutubeTranscript(
    input: FetchTranscriptInput,
  ): Promise<FetchTranscriptOutput>;

  /** @deprecated Use `callFunction` instead.  */
  fetchTweet(input: FetchTweetInput): Promise<FetchTweetOutput>;
  /** @deprecated Use `callFunction` instead.  */
  analyzeImageContent(
    input: AnalyzeImageContentInput,
  ): Promise<AnalyzeImageContentOutput>;
  /** @deprecated Use `callFunction` instead.  */
  fetchImageProxy(input: FetchImageProxyInput): Promise<FetchImageProxyOutput>;
  /** @deprecated Use `callFunction` instead.  */
  saveLinkedInPost(
    input: SaveLinkedInPostInput,
  ): Promise<SaveLinkedInPostOutput>;
}
