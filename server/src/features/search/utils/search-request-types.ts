import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  PreparedSearchRequest,
  SearchResultProjection,
} from "@app/common/features/search/logic";
import type { SearchDateBasis } from "@app/common/features/search/types";
import type { PersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import type { ViewExpression } from "@app/common/features/views/types";
import type {
  SearchIncludeNotesOption,
  SearchQualityWarning,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchRerankProfile } from "../logic/search-rerank-logic";

export type SearchRewriteMetadata = NonNullable<
  PreparedSearchRequest["searchParams"]["searchRewrite"]
>;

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

export interface SearchContentResult {
  results: ContentEntity[];
  extraEntities?: ContentEntity[];
  chunkMatches?: Array<{
    resultId: string;
    contentEntityId: string;
    sourceContentEntityId: string;
  }>;
  error?: string;
  meta?: SearchContentMeta;
}

interface SearchContentMeta {
  offset: number;
  limit: number;
  returnedCount: number;
  hasMore?: boolean;
  nextOffset?: number;
  searchSessionId?: string;
  searchSessionExpiresAt?: string;
  searchSessionReused?: boolean;
  searchQueryEventId?: string;
  baseResultIds?: string[];
  searchRewriteStatus?: SearchRewriteMetadata["status"];
  searchRewriteWarning?: SearchRewriteMetadata["warning"];
  searchQualityWarning?: SearchQualityWarning;
  rerankApplied: boolean;
  usageMicrosCharged: number;
  remainingUsageBalance: {
    usageBalancePaygMicros: number;
    usageBalanceSubscriptionMicros: number;
    total: number;
  };
  retrievalDebug?: SearchRetrievalDebug;
}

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
