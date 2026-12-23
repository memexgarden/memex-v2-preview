import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchQualityWarning,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchRewriteMetadata } from "../logic/types";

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
