import type { SearchContentRawOutput } from "@app/common/features/cloud-functions/services/types";
import { hydrateCompactTagEntities } from "@app/common/features/page-interactions/utils/compact-tag";
import type { SearchBackgroundContentInput } from "../logic/types";

/** The input of the search function. Only the coverage ranking choice comes from the resolved parameters. */
export const buildSearchFunctionInput = (
  params: SearchBackgroundContentInput,
  resolvedParams: Pick<
    SearchBackgroundContentInput,
    "enableExperimentalCoverageRanking"
  >,
) => ({
  query: params.query,
  searchSessionId: params.searchSessionId,
  searchMode: params.searchMode,
  enableExperimentalCoverageRanking:
    resolvedParams.enableExperimentalCoverageRanking,
  rewriteQuery: params.rewriteQuery,
  forceFullQueryProcessing: params.forceFullQueryProcessing,
  debugSearchRetrieval: params.debugSearchRetrieval,
  raw: true,
  enableRerank: params.enableRerank,
  rerankWindow: params.rerankWindow,
  includeFields: params.includeFields,
  excludeFields: params.excludeFields,
  tag: params.tag,
  tagMatchStrategy: params.tagMatchStrategy,
  dateFrom: params.dateFrom,
  dateTo: params.dateTo,
  tag_ids: params.tag_ids,
  contentTypes: params.contentTypes,
  siteDomains: params.siteDomains,
  contentEntityIds: params.contentEntityIds,
  namedEntityIds: params.namedEntityIds,
  viewIds: params.viewIds,
  scopeExpression: params.scopeExpression,
  includeUserLibrary: params.includeUserLibrary,
  timeRange: params.timeRange,
  dateBasis: params.dateBasis,
  sortBy: params.sortBy,
  offset: params.offset,
  limit: params.limit,
  relevanceThreshold: params.relevanceThreshold,
  includeNotes: params.includeNotes,
  includeChunkContext: params.includeChunkContext,
  twitterBotDashboardTid: params.twitterBotDashboardTid,
  demoSlug: params.demoSlug,
  publicToken: params.publicToken,
});

export const toSearchContentOutput = (
  response: SearchContentRawOutput,
  userId: string | undefined,
): SearchContentRawOutput => ({
  results: response.results || [],
  extraEntities: response.extraEntities || [],
  referencesByResultId: response.referencesByResultId || {},
  referencedEntities: response.referencedEntities || [],
  referencedTags: hydrateCompactTagEntities(response.referencedTags, userId),
  chunkContextsByResultId: response.chunkContextsByResultId || {},
  chunkMatchContextsByResultId: response.chunkMatchContextsByResultId || {},
  meta: response.meta,
  upgradeOptions: response.upgradeOptions,
});
