import type {
  SearchContentRawOutput,
  SearchChunkMatchContextsByResultId,
  SearchIncludeNotesOption,
  SearchResultEntity,
  ReferencesByResultId,
  SearchRetrievalDebugResultScore,
  SearchRetrievalDebug,
  SearchQualityWarning,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchServerPhaseTimings } from "./search-server-timing";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type {
  SearchResultProjection,
  PreparedSearchRequest,
} from "@app/common/features/search/logic";
import type { PersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import type { SearchChunkMatch } from "./search-execution-types";
import type { SearchRewriteMetadata } from "./search-request-types";
import type { SearchPageRerankModelSelection } from "./rerank-search-page";

export const SEARCH_SESSION_PAYLOAD_V2 = "search-session-payload-v2";

export type DeferredSearchChunkContexts = {
  chunkContextsByResultId: SearchContentRawOutput["chunkContextsByResultId"];
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
};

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

export type SearchSessionSnapshotPayloadV2 = {
  rankingDependsOnTags?: boolean;
  version: typeof SEARCH_SESSION_PAYLOAD_V2;
  rerankedBlock?: {
    start: number;
    candidateIds: string[];
    rerankApplied: boolean;
  };
  earlierCandidateIds?: string[];
  followingBlocks?: Record<string, SearchSessionSnapshotPayloadV2>;
  nextBlockStart?: number;
  retrievalBackend?: string;
  baseResultIds: string[];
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

export type SearchFlowOutput = SearchContentRawOutput & {
  meta: SearchContentRawOutput["meta"] & { searchSessionRebuilt?: boolean };
};
export type SharedSearchExecution = {
  output: SearchFlowOutput;
  afterResponse?: () => Promise<void>;
  chunks?: Promise<DeferredSearchChunkContexts>;
  timings?: SearchServerPhaseTimings;
};
