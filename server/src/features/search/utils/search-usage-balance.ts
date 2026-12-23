import type { SearchRemainingUsageBalance } from "@app/common/features/search/utils/stream-search";

export const EMPTY_SEARCH_REMAINING_USAGE_BALANCE: SearchRemainingUsageBalance =
  {
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    total: 0,
  };
