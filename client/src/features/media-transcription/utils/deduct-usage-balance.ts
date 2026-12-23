import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type {
  UsageBalanceInput,
  UsageBalanceResult,
} from "@app/common/features/entitlements/types";
import { normalizeUsageMicros } from "@app/common/features/core/utils/billing/usage-balance";

export interface UsageBalanceStorageInterface {
  getEntitlement(userId: string): Promise<UsageEntitlement | null>;
  updateEntitlement(
    userId: string,
    data: Partial<UsageEntitlement>,
  ): Promise<void>;
}

export async function deductUsageBalance(
  storage: UsageBalanceStorageInterface,
  input: UsageBalanceInput,
): Promise<UsageBalanceResult> {
  const entitlement = await storage.getEntitlement(input.userId);
  const usageBalanceSubscriptionMicros = normalizeUsageMicros(
    entitlement?.usageBalanceSubscriptionMicros,
  );
  const usageBalancePaygMicros = normalizeUsageMicros(
    entitlement?.usageBalancePaygMicros,
  );

  return {
    success: true,
    remainingUsageBalance: {
      usageBalancePaygMicros,
      usageBalanceSubscriptionMicros,
    },
  };
}
