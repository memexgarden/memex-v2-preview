import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchContentMeta } from "@app/common/features/cloud-functions/services/types";
import { DEFAULT_SEARCH_LIMIT } from "@app/common/features/search/utils/search-constants";

export function buildFallbackSearchMeta(params: {
  offset?: number;
  limit?: number;
  results: ContentEntity[];
  meta?: SearchContentMeta;
}): SearchContentMeta {
  return (
    params.meta ?? {
      offset: params.offset ?? 0,
      limit: params.limit ?? DEFAULT_SEARCH_LIMIT,
      returnedCount: params.results.length,
      rerankApplied: false,
      usageMicrosCharged: 0,
      remainingUsageBalance: {
        usageBalancePaygMicros: 0,
        usageBalanceSubscriptionMicros: 0,
        total: 0,
      },
    }
  );
}
