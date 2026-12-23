import type { SearchContentRawOutput } from "@app/common/features/cloud-functions/services/types";

export const resolveInitialSearchPaginationMeta = (params: {
  shouldPageRankedResults: boolean;
  shouldCreateSearchSession: boolean;
  sessionPersistenceFailed: boolean;
  searchSessionId?: string;
  searchSessionExpiresAt?: string;
  requestedOffset: number;
  requestedLimit: number;
  visibleBaseResultCount: number;
  totalBaseResultCount: number;
}): Pick<
  SearchContentRawOutput["meta"],
  | "hasMore"
  | "nextOffset"
  | "searchSessionId"
  | "searchSessionExpiresAt"
  | "searchPaginationWarning"
> => {
  const hasUndisplayedResults =
    params.requestedOffset + params.visibleBaseResultCount <
    params.totalBaseResultCount;
  const hasFullPage = params.visibleBaseResultCount >= params.requestedLimit;
  const hasSessionBackedPaging =
    !params.shouldCreateSearchSession ||
    (params.searchSessionId != null && !params.sessionPersistenceFailed);

  return {
    hasMore: params.shouldCreateSearchSession
      ? params.shouldPageRankedResults &&
        hasSessionBackedPaging &&
        hasUndisplayedResults
      : hasFullPage,
    ...(!params.sessionPersistenceFailed
      ? {
          nextOffset: params.requestedOffset + params.visibleBaseResultCount,
          searchSessionId: params.searchSessionId,
          searchSessionExpiresAt: params.searchSessionExpiresAt,
        }
      : {}),
    ...(params.sessionPersistenceFailed && hasUndisplayedResults
      ? {
          searchPaginationWarning: "search_pagination_unavailable" as const,
        }
      : {}),
  };
};
