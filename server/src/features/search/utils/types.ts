import type { Deferred, Effect } from "effect";
import type { SearchRewriteResult } from "../../open-router/types";
import type {
  JevSearchClassification,
  SearchRewriteMetadata,
  SearchRerankModelSelection,
  JevSearchRerankModelSelection,
} from "../logic/types";
import type {
  SearchContentRawOutput,
  SearchChunkMatchContextsByResultId,
  SearchRetrievalDebugResultScore,
  SearchChunkMatchContext,
  SearchRetrievalDebug,
  SearchIncludeNotesOption,
  SearchQualityWarning,
  SearchResultEntity,
  ReferencesByResultId,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchServerTiming } from "@app/common/features/search-performance/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type {
  ContentEntity,
  TagEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { NamedEntitySearchEvidence } from "@app/common/features/named-entities/types";
import type {
  SearchResultProjection,
  PreparedSearchRequest,
} from "@app/common/features/search/utils/stream-search";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SharedWork } from "./shared-work";

export interface LibraryInvalidationListenerInterface {
  readonly configured: boolean;
  readonly status: LibraryInvalidationListenerStatus;
  isHealthy(): boolean;
  ensureStarted(): void;
  subscribe(subscriber: LibraryInvalidationSubscriber): () => void;
  shutdown(): Promise<void>;
}

export type LibraryInvalidationListenerStatus =
  "unconfigured" | "connecting" | "connected" | "disconnected";

export type LibraryInvalidationSubscriber = {
  // Both callbacks must complete their cache changes synchronously.
  onInvalidation(event: LibraryInvalidation): void;
  onDisconnectFlush(): void;
};

export type LibraryInvalidation =
  | { kind: "library"; userId: string; version: number }
  | { kind: "tags"; userId: string; contentId?: string }
  | { kind: "view_access"; viewId: string; userId?: string };

export interface SearchL1CacheInterface {
  getEmbedding(key: SearchEmbeddingCacheKey): number[] | undefined;
  setEmbedding(key: SearchEmbeddingCacheKey, value: number[]): void;
  getOrLoadEmbedding(
    key: SearchEmbeddingCacheKey,
    load: () => Promise<number[] | undefined>,
  ): Promise<number[] | undefined>;
  getRewrite(key: SearchRewriteCacheKey): CachedSearchRewrite | null;
  setRewrite(key: SearchRewriteCacheKey, entry: CachedSearchRewrite): void;
  getOrLoadRewrite(
    key: SearchRewriteCacheKey,
    load: () => Promise<CachedSearchRewrite | null>,
  ): Promise<CachedSearchRewrite | null>;
}

export type SearchEmbeddingCacheKey = {
  userId: string;
  model: string;
  queryHash: string;
};

export type SearchRewriteCacheKey = { userId: string; cacheKey: string };

export type CachedSearchRewrite = {
  rewriteResult: SearchRewriteResult;
  jevClassification?: JevSearchClassification;
  expiresAt: string;
};

export interface SearchSessionStoreInterface {
  libraryMarker(userId: string): string;
  observeLibraryMarker(userId: string, marker: string): void;
  beginWrite(
    userId: string,
    signal: AbortSignal,
  ): { valid: () => boolean; finish: () => void };
  beginListBuild(
    userId: string,
    key: string,
  ): { signal: AbortSignal; finish: () => void };
  cancelOtherListBuild(userId: string, key: string): void;
  coalesce(
    userId: string,
    hash: string,
    execute: (
      signal: AbortSignal,
    ) => Effect.Effect<SharedSearchExecution, unknown>,
  ): Effect.Effect<SharedSearchExecution, unknown>;
  isCurrent(entry: MemorySearchSession): boolean;
  setPage(
    entry: MemorySearchSession,
    key: string,
    page: HydratedPageEntry | Promise<HydratedPageEntry>,
  ): void;
  get(
    userId: string,
    id: string,
    expectedKey: string,
  ): MemorySearchSession | undefined;
  findLatest(userId: string, key: string): MemorySearchSession | undefined;
  put(
    userId: string,
    key: string,
    state: SearchSessionState,
    id?: string,
  ): MemorySearchSession;
  resize(entry: MemorySearchSession): void;
  delete(entry: MemorySearchSession): void;
  attachQueryEvent(userId: string, id: string, eventId: string): void;
  invalidateFilteredViews(userId: string, contentId?: string): void;
  invalidateUser(userId: string): void;
  clearAll(): void;
  startInvalidation(
    deps: Pick<FunctionHandlerDeps, "searchRuntimeWorkflow" | "searchWorkflow">,
  ): LibraryInvalidationListenerInterface;
}

export type SharedSearchExecution = {
  output: SearchFlowOutput;
  afterResponse?: () => Promise<void>;
  chunks?: Promise<DeferredSearchChunkContexts>;
  timings?: SearchServerPhaseTimings;
};

export type SearchFlowOutput = SearchContentRawOutput & {
  meta: SearchContentRawOutput["meta"] & { searchSessionRebuilt?: boolean };
};

export type DeferredSearchChunkContexts = {
  chunkContextsByResultId: SearchContentRawOutput["chunkContextsByResultId"];
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
};

export type SearchServerPhaseTimings = Pick<
  SearchServerTiming,
  | "preparationMs"
  | "rewriteMs"
  | "classificationMs"
  | "namedEntityMs"
  | "embeddingMs"
  | "retrievalMs"
  | "rerankMs"
  | "hydrationMs"
  | "sessionSource"
  | "sessionMs"
>;

export type MemorySearchSession = {
  id: string;
  key: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  bytes: number;
  state: SearchSessionState;
  pages: Map<string, HydratedPageEntry | Promise<HydratedPageEntry>>;
  filteredViews: Map<string, SearchSessionFilteredView>;
  blockBuilds: Map<number, SharedWork<unknown>>;
  userQueryEventId?: string;
};

export type SearchSessionState =
  | {
      status: "building";
      result: Deferred.Deferred<SearchSessionSnapshotPayloadV2, unknown>;
      /** Set when only the waiting requests keep the build alive. */
      work?: SharedWork<unknown>;
    }
  | { status: "ready"; payload: SearchSessionSnapshotPayloadV2 };

export type SearchSessionSnapshotPayloadV2 = {
  rankingDependsOnTags?: boolean;
  version: typeof SEARCH_SESSION_PAYLOAD_V2;
  rerankedBlock?: {
    start: number;
    candidateIds: string[];
    rerankApplied: boolean;
    /** The judge chose the good matches, in this block or in the ones before. */
    isJudged: boolean;
    /** No results follow this block, though the search found more. */
    endsList: boolean;
  };
  earlierCandidateIds?: string[];
  followingBlocks?: Record<string, SearchSessionSnapshotPayloadV2>;
  nextBlockStart?: number;
  retrievalBackend?: string;
  baseResultIds: string[];
  /** The results that match the query itself, and not only its topic. */
  goodMatchResultIds?: string[];
  resultContentIdsByResultId: Record<string, string>;
  resultTypesByResultId: Record<string, PersistedContentEntityType>;
  resultScores: SearchRetrievalDebugResultScore[];
  chunkMatches: SearchChunkMatch[];
  hydration: {
    retrievalMode: SearchRetrievalDebug["retrievalMode"];
    projection: SearchResultProjection;
    searchParams: PreparedSearchRequest["searchParams"];
    includeNotes?: SearchIncludeNotesOption;
  };
  /** The user's library state when the list was ranked. */
  libraryChangeMarker?: string;
  /** The text and model of `hydration.searchParams.queryEmbedding`. */
  queryEmbeddingText?: string;
  queryEmbeddingModel?: string;
  /** Whether the list holds every match, so no search can add to it. */
  listComplete?: boolean;
  /**
   * The list was ranked from Qdrant's user scope without checking the
   * library. Each page keeps only candidates that are still saved.
   */
  pageMembershipCheck?: boolean;
  /**
   * The search that built the list, and the page it showed before the
   * list existed. Later pages of that search continue after this page.
   */
  originRequestHash?: string;
  originFirstPageResultIds?: string[];
  searchRewriteStatus?: SearchRewriteMetadata["status"];
  searchRewriteWarning?: SearchRewriteMetadata["warning"];
  searchQualityWarning?: SearchQualityWarning;
  rerankModelSelection?: SearchPageRerankModelSelection;
  retrievalDebug?: SearchRetrievalDebug;
};

export const SEARCH_SESSION_PAYLOAD_V2 = "search-session-payload-v2";

export type SearchChunkMatch = SearchExecutionResult["chunkMatches"][number];

export type SearchExecutionResult = {
  results: ContentEntity[];
  extraEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  chunkMatches: Array<{
    resultId: string;
    contentEntityId: string;
    sourceContentEntityId: string;
    evidenceScore?: number;
    contributionScore?: number;
    namedEntityEvidence?: NamedEntitySearchEvidence[];
  }>;
  /** Ranking-only output: each result's matched chunks in match order. */
  rankingMatchedChunksByResultId?: Record<string, RankingMatchedChunk[]>;
  lexicalCoverageEvidenceByResultId?: Record<string, string[]>;
  exactChunkMatchesByResultId?: Record<string, SearchChunkMatchContext[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
  /**
   * The ranking did not check library membership: each visible page must
   * keep only candidates that are still saved (`selectSavedLibraryPage`).
   */
  pageMembershipCheckApplied?: boolean;
};

export type RankingMatchedChunk = { searchChunkId: string; isTitle: boolean };

export type SearchPageRerankModelSelection =
  SearchRerankModelSelection | JevSearchRerankModelSelection;

export type HydratedPageEntry = {
  resultIds: string[];
  /**
   * A membership-checked page: the candidates it consumed, through its
   * last result, and whether a saved candidate follows them.
   */
  savedLibraryPage?: {
    consumedCandidateCount: number;
    hasMoreCandidates: boolean;
  };
  includeNotes?: SearchIncludeNotesOption;
  projection: SearchResultProjection;
  includeChunkContext: boolean;
  results: SearchResultEntity[];
  extraEntities: ContentEntity[];
  referencesByResultId: ReferencesByResultId;
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
};

export type SearchSessionFilteredView = {
  ids: string[];
  eligibleContentIds?: Set<string>;
};
