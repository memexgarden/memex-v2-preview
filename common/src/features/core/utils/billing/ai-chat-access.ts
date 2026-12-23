import {
  isLifetimeBillingPlan,
  PAYG_BILLING_PLAN_ID,
  resolveBillingPlanCatalogEntry,
} from "./billing-plan-catalog";
import { isCreditPackPlanId } from "@app/common/features/entitlements/types";
import { AI_MANAGED_CHAT_MIN_START_USAGE_MICROS } from "./content-save-prices";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { isFreeTrialActive } from "./free-trial";

export function hasActiveAiChatSubscription(
  entitlement: UsageEntitlement | null | undefined,
): boolean {
  if (isFreeTrialActive(entitlement)) {
    return true;
  }

  if (entitlement?.status !== "active") {
    return false;
  }

  return (
    isCreditPackPlanId(entitlement.currentPlanId) ||
    entitlement.currentPlanId === PAYG_BILLING_PLAN_ID ||
    resolveBillingPlanCatalogEntry(entitlement.currentPlanId)
      ?.isSubscription === true ||
    isLifetimeBillingPlan(entitlement.currentPlanId)
  );
}

export function hasSufficientAiChatUsageBalance(
  entitlement: UsageEntitlement | null | undefined,
): boolean {
  return (
    (entitlement?.usageBalancePaygMicros ?? 0) +
      (entitlement?.usageBalanceSubscriptionMicros ?? 0) >=
    AI_MANAGED_CHAT_MIN_START_USAGE_MICROS
  );
}
