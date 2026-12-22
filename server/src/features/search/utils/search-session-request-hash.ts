import { NAMED_ENTITY_QUERY_POLICY_VERSION } from "@app/common/features/named-entities/query";
import {
  getSemanticAnchorEligibilityMode,
  SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
  SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
  SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
} from "./semantic-anchor-planning";
import { SEARCH_REWRITE_DECISION_VERSION } from "./search-rewrite-decision";
import { sha256Hex } from "./search-query-embedding-cache";
import { searchRetrievalIdentity } from "./retrieval-backend";
import type { SearchFlowInput } from "./search-request-types";
import {
  getSearchRetrievalConfiguration,
  getSearchRewritePipelineVersions,
  getSearchRewriteDecisionMode,
} from "./search-configuration";

const SEARCH_SESSION_REQUEST_VERSION = "search-session-request-v6";

export const buildSearchSessionRequestHash = async (params: {
  userId: string;
  input: SearchFlowInput;
  searchMode: "lexical" | "hybrid";
  namedEntityIndexingEnabled?: boolean;
  rankedBlock?: Record<string, unknown>;
}): Promise<string> =>
  sha256Hex({
    userId: params.userId,
    rankedBlock: params.rankedBlock,
    enableExperimentalCoverageRanking:
      params.input.enableExperimentalCoverageRanking,
    query: params.input.query?.trim() ?? "",
    parseQueryOperators:
      params.input.parseQueryOperators === false ? false : undefined,
    rewriteQuery: params.input.rewriteQuery,
    forceFullQueryProcessing: params.input.forceFullQueryProcessing,
    debugSearchRetrieval: params.input.debugSearchRetrieval || undefined,
    searchMode: params.searchMode,
    retrievalBackend: searchRetrievalIdentity(
      params.userId,
      getSearchRetrievalConfiguration(),
    ),
    rewritePipelineVersions: getSearchRewritePipelineVersions(),
    namedEntityQueryPolicyVersion: NAMED_ENTITY_QUERY_POLICY_VERSION,
    namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
    rewriteDecisionMode: getSearchRewriteDecisionMode(),
    rewriteDecisionVersion: SEARCH_REWRITE_DECISION_VERSION,
    semanticAnchorEligibilityMode: getSemanticAnchorEligibilityMode(),
    semanticAnchorEligibilityVersion: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
    semanticAnchorRetrievalConfidenceVersion:
      SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
    semanticAnchorMaximumWeakTopWeightedEvidence:
      SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
    twitterBotDashboardTid: params.input.twitterBotDashboardTid,
    demoSlug: params.input.demoSlug,
    publicToken: params.input.publicToken,
    viewIds: params.input.viewIds,
    tagName: params.input.tagName,
    tagId: params.input.tagId,
    tag: params.input.tag,
    tag_ids: params.input.tag_ids,
    tagMatchStrategy: params.input.tagMatchStrategy,
    dateFrom: params.input.dateFrom,
    dateTo: params.input.dateTo,
    timeRange: params.input.timeRange,
    contentTypes: params.input.contentTypes,
    siteDomains: params.input.siteDomains,
    contentEntityIds: params.input.contentEntityIds,
    namedEntityIds: params.input.namedEntityIds,
    scopeExpression: params.input.scopeExpression,
    includeUserLibrary: params.input.includeUserLibrary,
    dateBasis: params.input.dateBasis,
    sortBy: params.input.sortBy,
    includeNotes: params.input.includeNotes,
    includeChunkContext: params.input.includeChunkContext,
    relevanceThreshold: params.input.relevanceThreshold,
    enableRerank: params.input.enableRerank,
    forceRerank: params.input.forceRerank,
    rerankProfile: params.input.rerankProfile,
    rerankWindow: params.input.rerankWindow,
    version: SEARCH_SESSION_REQUEST_VERSION,
  });
