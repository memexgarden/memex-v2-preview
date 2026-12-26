import type { Effect } from "effect";
import type {
  NamedEntitySearchEvidence,
  NamedEntityKind,
  NamedEntityQueryMention,
} from "@app/common/features/named-entities/types";
import type {
  FunctionHandlerDeps,
  SearchRequest,
} from "../../core/handlers/types";
import type { BackendLogicProps } from "../../core/logic/types";
import type {
  TypeSafeEvaluateOptions,
  TypeSafeEvaluation,
  TypeSafeQuestions,
} from "../../typesafe/services/types";
import type { SearchRewriteResult } from "../../open-router/types";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/types";
import type { QdrantFilter } from "../types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { ViewExpression } from "@app/common/features/views/types";
import type { SearchDateBasis } from "@app/common/features/search/types";
import type {
  SearchIncludeNotesOption,
  SearchContentResponseMode,
  SearchContentRawOutput,
  SearchContentLlmReadyOutput,
  SearchContentLightweightOutput,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SearchResultProjection,
  PreparedSearchRequest,
} from "@app/common/features/search/utils/stream-search";

export type JevBillingContext = ReturnType<
  FunctionHandlerDeps["aiBillingWorkflow"]["getRequestUserActionBillingContext"]
>;

export type JevSearchDeps = BackendLogicProps<
  never,
  "openRouter" | "typeSafe"
> & {
  evaluateJev: <const Q extends TypeSafeQuestions>(
    options: TypeSafeEvaluateOptions<Q>,
    billingContext: JevBillingContext,
  ) => Promise<TypeSafeEvaluation<Q> & { source: "openrouter" | "typesafe" }>;
};

export type QueryNamedEntityCandidate = {
  mentionKey: string;
  namedEntityId: string;
  canonicalName: string;
  kind: NamedEntityKind;
  matchedAlias: string;
  matchMethod: "exact" | "prefix" | "fuzzy";
  similarity: number;
  description?: string;
  disambiguationHint?: string;
};

export type QueryNamedEntityAmbiguityCase = {
  mention: NamedEntityQueryMention;
  candidates: QueryNamedEntityCandidate[];
};

export type QueryNamedEntityAmbiguityInput = {
  query: string;
  cases: QueryNamedEntityAmbiguityCase[];
};

export type QueryNamedEntityAmbiguityDecision = {
  mentionKey: string;
  namedEntityId?: string;
  confidence?: number;
};

type SearchRerankEvidenceChunk = {
  role: "matched" | "context";
  index: number;
  type: string;
  text: string;
};

export type SearchRerankEvidenceSummary = {
  matchedSourceContentId: string;
  evidenceScore?: number;
  contributionScore?: number;
  namedEntityEvidence?: NamedEntitySearchEvidence[];
  chunks: SearchRerankEvidenceChunk[];
};

export type SearchRerankCandidateSummary = {
  id: string;
  type: string;
  title?: string;
  url?: string;
  evidence: SearchRerankEvidenceSummary[];
  entitySearchableText?: string;
  fallbackSearchableText?: string;
};

export interface JevNamedEntityAmbiguityLogicInterface {
  resolve(params: {
    input: QueryNamedEntityAmbiguityInput;
    billingContext: JevBillingContext;
    signal?: AbortSignal;
  }): Promise<QueryNamedEntityAmbiguityDecision[]>;
}

export interface JevSearchQueryClassificationLogicInterface {
  classify(input: {
    query: string;
    billingContext: JevBillingContext;
    signal?: AbortSignal;
  }): Promise<JevSearchClassification>;
}

export type JevSearchClassification = Pick<
  SearchRewriteResult,
  "queryIntent" | "detectedContentTypes" | "mediaIntent"
> & {
  probabilities: {
    queryIntent: Record<string, number>;
    platform: Record<string, number>;
    mediaKind: Record<string, number>;
    contentTypes: Record<string, number>;
  };
  model: string;
  source?: "openrouter" | "typesafe";
};

export interface JevSearchRerankLogicInterface {
  rerank(params: {
    query: string;
    candidates: SearchRerankCandidateSummary[];
    model?: string;
    billingContext: JevBillingContext;
    signal?: AbortSignal;
  }): Promise<{
    rankedIds: string[];
    /** The candidates that the reranker is confident are the answer. */
    confidentIds: string[];
    rerankModelSelection: JevSearchRerankModelSelection;
  }>;
}

export interface JevSearchMatchLogicInterface {
  /** The IDs of the candidates that are about what the query asks for. */
  findGoodMatches(params: {
    query: string;
    candidates: SearchRerankCandidateSummary[];
    billingContext: JevBillingContext;
    signal?: AbortSignal;
  }): Promise<string[]>;
}

export type JevSearchRerankModelSelection = {
  source: "openrouter" | "typesafe";
  model: string;
};

export interface QdrantChunkIndexingLogicPluginInterface {
  prepare(params: {
    entityId: string;
    chunks: QdrantChunkInput[];
  }): Effect.Effect<number | null, unknown>;
  syncEntity(params: {
    entityId: string;
    chunks: QdrantChunkInput[];
    deleteStaleWhenEmpty?: boolean;
  }): Effect.Effect<number | null, unknown>;
  /**
   * Writes the content's current library users to its existing Qdrant
   * points. Library writes bump the content's sync revision, so the update
   * is fenced against older point writes the same way indexing is.
   */
  syncSearchContentUserIds(params: {
    contentId: string;
  }): Effect.Effect<void, unknown>;
  deleteSearchContentPoints(params: {
    contentId: string;
  }): Effect.Effect<void, unknown>;
  collectUserSearchIndexTargets(params: {
    userId: string;
  }): Effect.Effect<
    { ownedContentIds: string[]; libraryContentIds: string[] },
    unknown
  >;
  syncDeletedUserSearchIndex(params: {
    ownedContentIds: string[];
    libraryContentIds: string[];
  }): Effect.Effect<void, unknown>;
}

export type QdrantChunkInput = {
  id: string;
  text: string;
  chunk_type: string;
};

export interface SearchRerankLogicInterface {
  rerankCandidates(
    params: SearchRerankRequest & {
      query: string;
      candidates: SearchRerankCandidateSummary[];
      rerankProfile?: SearchRerankProfile;
      rerankModelSelection?: SearchRerankModelSelection;
      maxRankedIds?: number;
    },
  ): Promise<
    | {
        status: "applied";
        rankedIds: string[];
        rerankModelSelection: SearchRerankModelSelection;
      }
    | {
        status: "invalid_response";
        rankedIds: string[];
        rerankModelSelection: SearchRerankModelSelection;
      }
  >;
}

export type SearchRerankRequest = Pick<
  FunctionHandlerDeps,
  "request" | "userId"
>;

export type SearchRerankProfile = "default" | "source-discovery";

export type SearchRerankModelSelection =
  | {
      source: "provider";
      model: string;
      provider: AiRuntimeProvider;
    }
  | {
      source: "openrouter";
      model:
        | typeof OPENROUTER_RERANK_MODEL
        | typeof OPENROUTER_RERANK_FALLBACK_MODEL;
    };

export const OPENROUTER_RERANK_MODEL = "qwen/qwen3.7-flash";

export const OPENROUTER_RERANK_FALLBACK_MODEL = "qwen/qwen3.5-flash-02-23";

export type SearchRetrievalInput = {
  params: Parameters<SearchRetrievalExecutor>[0];
  context: SearchRetrievalContext;
  configuration: SearchRetrievalConfiguration;
  onTiming?: (timing: SearchRetrievalTiming) => void;
  preResolvedScope?: PreResolvedQdrantSearchScope;
  signal?: AbortSignal;
};

interface SearchRetrievalContext {
  apiUrl: string;
  apiKey: string;
  authorizationHeader: string;
}

export interface SearchRetrievalConfiguration {
  collection?: string;
}

export interface SearchRetrievalTiming {
  backend: "postgres" | "qdrant";
  scopeMode?: QdrantScopeMode;
  scopeMs: number;
  candidateMs: number;
  compositionMs: number;
  compositionTransport?: "direct-pg" | "postgrest";
  poolAcquireMs?: number;
  transactionSetupMs?: number;
  queryRoundTripMs?: number;
  commitMs?: number;
  totalMs: number;
  candidateLimit: number;
  moreCandidates?: boolean;
  lexicalCandidates: number;
  vectorCandidates: number;
  results: number;
}

type QdrantScopeMode = "postgres_content_ids" | "direct_user_ids";

export interface PreResolvedQdrantSearchScope {
  scopeKey: string;
  resolve: () => Promise<QdrantContentScope>;
}

export interface QdrantContentScope {
  mode: QdrantScopeMode;
  contentIds: string[];
  namedEntityContentIds: string[];
  filter: QdrantFilter;
}

export interface SearchContentApiLogicInterface {
  execute(
    input: SearchContentApiInput,
    request: SearchRequest,
  ): Promise<SearchContentApiOutput>;
}

export type SearchContentApiInput = SearchContentInput & {
  raw?: boolean;
  responseMode?: SearchContentResponseMode;
  enableRerank?: boolean;
  rerankWindow?: number;
  includeTags?: boolean;
  includeNotes?: SearchIncludeNotesOption;
  debugSearchRetrieval?: boolean;
};

export interface SearchContentInput {
  query?: string;
  parseQueryOperators?: boolean;
  siteDomains?: string[];
  searchSessionId?: string;
  rewriteQuery?: boolean;
  forceFullQueryProcessing?: boolean;
  debugSearchRetrieval?: boolean;
  searchMode?: "lexical" | "hybrid";
  enableExperimentalCoverageRanking?: boolean;
  includeChunkContext?: boolean;
  twitterBotDashboardTid?: string;
  demoSlug?: string;
  publicToken?: string;
  viewIds?: string[];
  includeFields?: string[];
  excludeFields?: string[];
  tagName?: string;
  tagId?: string;
  tag?: string;
  tag_ids?: string[];
  tagMatchStrategy?: "AND" | "OR";
  dateFrom?: string;
  dateTo?: string;
  timeRange?: { start?: number; end?: number };
  contentTypes?: PersistedContentEntityType[];
  contentEntityIds?: string[];
  namedEntityIds?: string[];
  scopeExpression?: ViewExpression;
  includeUserLibrary?: boolean;
  dateBasis?: SearchDateBasis;
  sortBy?: "date-asc" | "date-desc";
  offset?: number;
  limit?: number;
  includeNotes?: SearchIncludeNotesOption;
  relevanceThreshold?: number;
}

export type SearchContentApiOutput =
  | SearchContentRawOutput
  | SearchContentLlmReadyOutput
  | SearchContentLightweightOutput;

export interface ProcessPdfEmbeddingsLogicInterface {
  execute(
    input: ProcessPdfEmbeddingsInput,
    request: PdfEmbeddingRequest,
  ): Effect.Effect<
    {
      success: boolean;
      embeddingUpdated: boolean;
      message?: string;
    },
    unknown
  >;
}

export type ProcessPdfEmbeddingsInput = {
  entity_id?: string;
  chunk_index_start?: number;
  limit?: number;
  job_id?: string;
};

export type PdfEmbeddingRequest = Pick<FunctionHandlerDeps, "userId">;

export interface StreamSearchLogicInterface {
  execute(
    input: StreamSearchInput,
    request: SearchRequest,
  ): Effect.Effect<Response, unknown>;
}

export type StreamSearchInput = SearchFlowInput & {
  streamLibraryBrowse?: boolean;
  libraryBrowseCursor?: string;
  viewIds?: string[];
  /** The client's id of this search action (UUID), kept on its query event. */
  searchRequestId?: string;
  /** Sent by the public gateway's schedule or dashboard keep-alive to keep this function loaded. */
  warmUp?: boolean;
  /**
   * Warm upstream connections and, for signed-in dashboards, the library
   * index. The anonymous gateway keep-alive only warms connections.
   */
  warmConnections?: boolean;
};

export type SearchFlowInput = SearchContentInput & {
  enableRerank?: boolean;
  forceRerank?: boolean;
  persistSearchSession?: boolean;
  /**
   * Controls reuse of a stored search session for the same query. Both
   * reranked and non-reranked search sessions are reused by default on
   * repeat submits, paging, and filter narrowing (unless invalidated by a
   * library or view change); false explicitly bypasses cached sessions and
   * starts afresh.
   */
  reuseSearchSession?: boolean;
  rerankProfile?: SearchRerankProfile;
  rerankWindow?: number;
  includeTags?: boolean;
  projection?: SearchResultProjection;
};

export type SearchRewriteMetadata = NonNullable<
  PreparedSearchRequest["searchParams"]["searchRewrite"]
>;
