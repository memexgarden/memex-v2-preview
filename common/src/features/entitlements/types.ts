import { resolveBillingPlanCatalogEntry } from "@app/common/features/core/utils/billing/billing-plan-catalog";
import type { UsageEntitlement } from "./storage/types";

export type ModelCreditTopUpUsd = 10 | 25 | 50 | 100;

export type UsdMicros = number;

export type AIModelFundingSource = "prepaid" | "byok";

// A custom model always runs on the user's own AI subscription or OpenRouter
// key, hosted and self-hosted. Memex never pays for it.
export type AIModelSelection =
  | {
      kind: "auto";
    }
  | {
      kind: "custom";
      modelId: string;
      fundingSource: "byok";
    };

export interface UserAiActionContext {
  userActionId: string;
  userId: string;
  modelSelection: AIModelSelection;
}

export type AiBillingScope = "user_action" | "content_entity_processing";

export type AiActionAuthorizationStatus =
  "reserved" | "charged" | "released" | "cost_capture_failed";

export interface ModelCreditBalance {
  availableMicros: UsdMicros;
  reservedMicros: UsdMicros;
  deficitMicros: UsdMicros;
}

export interface AiActionUsageHistoryItem {
  userActionId: string;
  modelMode: "auto" | "custom";
  modelId: string | null;
  fundingSource: AIModelFundingSource | null;
  status: AiActionAuthorizationStatus;
  fixedChargeMicros: UsdMicros;
  providerCostUsd: string;
  modelCreditDebitMicros: UsdMicros;
  createdAt: string;
}

export interface ModelCreditFundingHistoryItem {
  fundingLotId: string;
  amountMicros: UsdMicros;
  remainingMicros: UsdMicros;
  reversedMicros: UsdMicros;
  status: "available" | "partially_reversed" | "reversed";
  createdAt: string;
}

export interface ModelCreditActivity {
  actions: AiActionUsageHistoryItem[];
  fundingLots: ModelCreditFundingHistoryItem[];
}

export interface OpenRouterCredentialStatus {
  configured: boolean;
  valid: boolean;
  keyHint: string | null;
  validatedAt: string | null;
  invalidatedAt: string | null;
  errorMessage: string | null;
}

export interface ModelCreditFundingResult {
  success: boolean;
  reason: "ok" | "funding_conflict" | "invalid_amount";
  fundingLotId: string | null;
  amountMicros: UsdMicros;
  availableMicrosGranted: UsdMicros;
  balance: ModelCreditBalance;
}

export interface ModelCreditReversalResult {
  success: boolean;
  reason: "ok" | "funding_not_found" | "invalid_amount";
  fundingLotId: string | null;
  cumulativeReversedMicros: UsdMicros;
  balance: ModelCreditBalance;
}

export type BillingPlanTierId =
  | "starter"
  | "reader"
  | "unlimited"
  | "analyst"
  | "creator"
  | "byok"
  | "lifetime"
  | "credits"
  | "selfhost";
export type BillingPricingMode = "payg" | "subscription" | "topup" | "lifetime";
export type BillingPeriod = "one_time" | "monthly" | "quarterly" | "yearly";
export type CreditPackPlanId =
  | "credit-pack-1000"
  | "credit-pack-2000"
  | "credit-pack-5000"
  | "credit-pack-10000"
  | "credit-pack-2625"
  | "credit-pack-5500"
  | "credit-pack-12500";
export type SelfHostPreorderPlanId = "self-host-preorder";
// Stored plan ids keep their original tier names because released clients
// only recognise those; the catalog maps them to Pro / Lifetime.
export type BillingPlanId =
  | "lifetime"
  | `${BillingPlanTierId}-${BillingPricingMode}-${BillingPeriod}`
  | `legacy-${BillingPlanTierId}-${BillingPricingMode}-${BillingPeriod}`
  | CreditPackPlanId
  | SelfHostPreorderPlanId;

export type ConsumeUserUsageBalanceReason =
  | "ok"
  | "insufficient_usage_balance"
  | "missing_profile"
  | "missing_entitlements";

export interface ConsumeUserUsageBalanceResult {
  success: boolean;
  reason: ConsumeUserUsageBalanceReason;
  remainingUsageBalance: {
    usageBalancePaygMicros: number;
    usageBalanceSubscriptionMicros: number;
  };
}

export interface PatchUserEntitlementsInput {
  userId: string;
  usageBalancePaygMicrosDelta?: number;
  usageBalanceSubscriptionMicrosDelta?: number;
  setUsageBalancePaygMicros?: number;
  setUsageBalanceSubscriptionMicros?: number;
  status?: UsageEntitlement["status"];
  lemonsqueezyId?: string;
  currentPlanId?: BillingPlanId;
  selfHostPreorderedAt?: number;
  updatedAt?: number;
}

export interface UsageBalanceInput {
  usageMicros: number;
  userId: string;
  now?: number;
  metadata: {
    action: string;
    details?: Record<string, unknown>;
  };
}

export interface UsageBalanceResult {
  success: boolean;
  remainingUsageBalance: {
    usageBalancePaygMicros: number;
    usageBalanceSubscriptionMicros: number;
  };
}

export interface SavedCard {
  brand: string;
  last4: string;
}

export interface GetSavedCardOutput {
  card: SavedCard | null;
}

/**
 * Buys a credit pack. `payment` charges the shared payment token right away;
 * `useSavedCard` charges the saved card and is refused unless the caller is
 * signed in with a session; with neither, the output is a payment link: the
 * Stripe page for a session, otherwise a Memex link that opens the Stripe page
 * when a person follows it within 7 days.
 */
export interface CheckoutInput {
  planId?: BillingPlanId;
  /** A plan id or Stripe price id, read when `planId` is missing. */
  variantId?: string | number;
  payment?: {
    provider: "stripe";
    sharedPaymentToken: string;
  };
  useSavedCard?: true;
  /** One id per purchase attempt, so a retried saved-card charge runs once. */
  purchaseId?: string;
}

/**
 * `payment_link`: the user pays on the Stripe page, also when the saved card
 * is missing or failed (`reason`). `entitlement` is set on the saved-card path.
 */
export type CheckoutOutput =
  | {
      status: "succeeded";
      planId: BillingPlanId;
      paymentIntentId: string;
      usageBalanceMicrosGranted: number;
      entitlement?: UsageEntitlement | null;
    }
  | {
      status: "requires_action" | "processing";
      planId: BillingPlanId;
      paymentIntentId: string;
    }
  | {
      status: "payment_link";
      planId: BillingPlanId;
      checkoutUrl: string;
      reason?: string;
    };

/** Opens the Stripe page of a link that `checkout` gave out without a session. */
export interface OpenCheckoutLinkInput {
  token: string;
}

export type OpenCheckoutLinkOutput = Extract<
  CheckoutOutput,
  { status: "payment_link" }
>;

export type RestorePurchaseOutcome =
  "up_to_date" | "transferred" | "transfer_pending" | "no_purchase";

export interface RestoreIOSPurchaseOutput {
  outcome: RestorePurchaseOutcome;
  error?: string;
}

export type SyncMobilePurchaseOutcome = RestorePurchaseOutcome;

export interface SyncMobilePurchaseOutput {
  outcome: SyncMobilePurchaseOutcome;
  entitlement: UsageEntitlement | null;
  error?: string;
}

export interface AgentCreateUserInput {
  targetUserEmail: string;
  targetUserName?: string;
  targetUserPicture?: string;
}

export interface AgentCreateUserOutput {
  userId: string;
  userEmail: string;
  isNewUser: true;
  apiKey: string;
  recoveryHint: string;
}

export interface AvailablePlan {
  id: BillingPlanId;
  tierId: BillingPlanTierId;
  planName: string;
  pricingMode: BillingPricingMode;
  billingPeriod: BillingPeriod;
  variantId: string | number;
  currency: "USD";
  amount: number;
  listAmount?: number;
  usageBalanceMicrosIncluded: number;
  isSubscription: boolean;
  isPublic?: boolean;
  setsCurrentPlan?: boolean;
  productId?: string | number;
}

export interface AvailablePlansOutput {
  environment: "production" | "development" | "unknown";
  isProduction: boolean;
  defaultPlanId?: BillingPlanId;
  plans: AvailablePlan[];
  recoveryHint: string;
}

export interface CurrentBillingSummary {
  kind: "trial" | "payg" | "subscription" | "lifetime";
  planName: string;
  planSubtext?: "monthly" | "yearly" | null;
  usageBalanceMicrosIncluded: number;
  trialEndsAt?: string | null;
  nextRenewalAt?: string | null;
  manageUrl?: string | null;
}

export type { UsageEntitlement } from "./storage/types";

// Retired plan ids still stored on older profiles resolve to the plan that
// replaced them, so callers only ever see ids from the current catalog.
export function resolveStoredBillingPlanId(
  value: unknown,
): BillingPlanId | undefined {
  return typeof value === "string"
    ? resolveBillingPlanCatalogEntry(value)?.id
    : undefined;
}

export const MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_UPGRADE_REQUEST";
export const MOBILE_UPGRADE_RESULT_EVENT_TYPE = "memex-mobile-upgrade-result";

export type MobileUpgradeResultStatus =
  "purchased" | "restored" | "cancelled" | "error";

export interface MobileUpgradeBridgeRequest {
  type: typeof MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE;
  requestId: string;
  source: string;
  userId?: string;
}

export interface MobileUpgradeBridgeResult {
  requestId: string;
  source: string;
  status: MobileUpgradeResultStatus;
  error?: string;
}

export function parseMobileUpgradeBridgeRequest(
  rawData: string,
): MobileUpgradeBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
      requestId?: string;
      source?: string;
      userId?: string;
    };

    if (
      parsed.type !== MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE ||
      typeof parsed.requestId !== "string" ||
      parsed.requestId.length === 0 ||
      typeof parsed.source !== "string" ||
      parsed.source.length === 0
    ) {
      return null;
    }

    return {
      type: parsed.type,
      requestId: parsed.requestId,
      source: parsed.source,
      userId:
        typeof parsed.userId === "string" && parsed.userId.length > 0
          ? parsed.userId
          : undefined,
    };
  } catch {
    return null;
  }
}

export const MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_RESTORE_PURCHASE_REQUEST";
export const MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE =
  "memex-mobile-restore-purchase-result";

export interface MobileRestorePurchaseBridgeRequest {
  type: typeof MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE;
  requestId: string;
  source: string;
}

export interface MobileRestorePurchaseBridgeResult {
  requestId: string;
  source: string;
  outcome: RestorePurchaseOutcome | "error";
  error?: string;
}

export function parseMobileRestorePurchaseBridgeRequest(
  rawData: string,
): MobileRestorePurchaseBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
      requestId?: string;
      source?: string;
    };

    if (
      parsed.type !== MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE ||
      typeof parsed.requestId !== "string" ||
      parsed.requestId.length === 0 ||
      typeof parsed.source !== "string" ||
      parsed.source.length === 0
    ) {
      return null;
    }

    return {
      type: parsed.type,
      requestId: parsed.requestId,
      source: parsed.source,
    };
  } catch {
    return null;
  }
}

export const CREDIT_PACK_PLAN_IDS: readonly CreditPackPlanId[] = [
  "credit-pack-1000",
  "credit-pack-2625",
  "credit-pack-5500",
  "credit-pack-12500",
];

export const SAVE_INSUFFICIENT_CREDITS_ERROR =
  "You are out of credits. Add credits to keep saving.";

export const SAVE_INSUFFICIENT_CREDITS_ERROR_CODE =
  "SAVE_CONTENT_INSUFFICIENT_CREDITS";

export class SaveInsufficientCreditsError extends Error {
  readonly errorCode = SAVE_INSUFFICIENT_CREDITS_ERROR_CODE;

  constructor(message = SAVE_INSUFFICIENT_CREDITS_ERROR) {
    super(message);
    this.name = "SaveInsufficientCreditsError";
  }
}

export function isCreditPackPlanId(id?: BillingPlanId | null): boolean {
  return CREDIT_PACK_PLAN_IDS.some((planId) => planId === id);
}

export const AI_PROVIDER_GATEWAY_HEADERS = {
  serviceToken: "x-agent-service-token",
  userId: "x-memex-user-id",
  aiMode: "x-memex-ai-mode",
  modelId: "x-memex-model-id",
  fundingSource: "x-memex-funding-source",
  billingScope: "x-memex-billing-scope",
  processingJobId: "x-memex-processing-job-id",
} as const;

export const AI_PROVIDER_GATEWAY_ERROR_CODES = [
  "provider_key_missing",
  "provider_key_invalid",
] as const;

export type AiProviderGatewayErrorCode =
  (typeof AI_PROVIDER_GATEWAY_ERROR_CODES)[number];

export function isAiProviderGatewayErrorCode(
  value: unknown,
): value is AiProviderGatewayErrorCode {
  return AI_PROVIDER_GATEWAY_ERROR_CODES.some((code) => code === value);
}
