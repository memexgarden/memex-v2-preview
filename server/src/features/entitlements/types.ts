import type { ContentBillingLogic } from "./logic/content-billing-logic";
import type { V1SubscriberGrantLogic } from "./logic/v1-subscriber-grant-logic";
import type { BackendStorageModules } from "../core/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type {
  BillingPlanId,
  AgentCreateUserInput,
  AgentCreateUserOutput,
  CurrentBillingSummary,
  CheckoutInput,
  CheckoutOutput,
  GetSavedCardOutput,
  RestoreIOSPurchaseOutput,
  SyncMobilePurchaseOutput,
} from "@app/common/features/entitlements/types";
import type { Effect } from "effect";

export * from "@app/common/features/entitlements/types";

export type EntitlementsAiBillingStorage = Pick<
  import("./storage/entitlements-storage").EntitlementsStorage,
  "grantModelCredits" | "setFundingReversal"
>;
export interface StripeModelCreditWebhookResource {
  id?: string;
  amount_subtotal?: number | null;
  currency?: string | null;
  payment_intent?: string | { id?: string } | null;
  payment_status?: string | null;
}

export interface StripeWebhookResource extends StripeModelCreditWebhookResource {
  amount?: number | null;
  charge?: string | { id?: string } | null;
  client_reference_id?: string | null;
  current_period_start?: number | null;
  customer_email?: string | null;
  items?: { data?: Array<{ current_period_start?: number }> };
  metadata?: Record<string, string | undefined> | null;
  status?: string | null;
}

export interface ModelCreditTopUpMetadata {
  userId: string;
  purchaseId: string;
  creditAmountMicros: number;
}

export interface ModelCreditStripeEventResult {
  handled: boolean;
  shouldClaimEvent: boolean;
  userId: string | null;
  productId: string | null;
  responseMessage: string;
}

export type GrantV1Subscriber = V1SubscriberGrantLogic["grantIfEligible"];

export type ContentBillingWorkflow = Pick<
  ContentBillingLogic,
  | "getTotalRemainingUsageBalanceMicros"
  | "resolveLibrarySaveChargeMicros"
  | "getMaxBillablePdfPages"
  | "assertCanStartSaveStep"
  | "chargeUsageBalance"
>;

export const PROCESSING_INSUFFICIENT_CREDITS_MESSAGE =
  "No-op: insufficient credits to start processing step";

export type ContentBillingOperations = {
  getBaseSaveUsageListPriceMicros: (contentType: string) => number;
  hasUsageBalanceToStartStep: (
    storage: BackendStorageModules,
    userId: string,
    requiredUsageMicros: number,
  ) => Promise<boolean>;
  resolveBillingUserIdForEntity: (params: {
    deps: Pick<FunctionHandlerDeps, "userId">;
    rowUserId?: string | null;
  }) => Promise<string | null>;
};

export type CheckoutOperations = {
  getOnboardingOfferDiscountCode: (
    params: {
      onboardingPath?: OnboardingPathDoc | null;
      now?: number;
      isProduction?: boolean;
      couponId?: string;
      forceApply?: boolean;
    },
    config: Pick<BillingCatalogConfig, "isProductionApp"> & {
      couponIds: { dev: string; prod: string };
    },
  ) => string | undefined;
};

export type BillingCatalogConfig = {
  isProductionApp: boolean;
  stripePriceIds: StripePriceIds;
};

// Stripe price ids belong to the operator's Stripe account, so they come
// from the deployment: STRIPE_PRICE_IDS is a JSON object of catalog plan id
// to its price ids. A credit pack's checkout uses its first id; every id
// listed is recognised in webhooks, so retired prices of old subscriptions
// stay listed.
export type StripePriceIds = Partial<Record<BillingPlanId, string[]>>;

export interface AgentCreateUserLogicInterface {
  create(
    payload: AgentCreateUserInput,
  ): Promise<AgentCreateUserOutput | { existingUserEmail: string }>;
}

export interface EntitlementsBillingPortalLogicInterface {
  createBillingPortalSession(
    userId: string | null,
  ): Promise<{ portalUrl: string }>;
}

export interface EntitlementsBillingSummaryLogicInterface {
  getCurrentBillingSummary(
    userId: string | null,
  ): Promise<CurrentBillingSummary>;
}

export interface EntitlementsCheckoutLogicInterface {
  /**
   * The one checkout of a credit pack: a shared payment token is charged
   * right away, `useSavedCard` charges the saved card, otherwise the output
   * is a payment link. `isSignedInSession` must say whether the
   * caller signed in with a session: an API key or a delegated token may
   * not spend the saved card.
   */
  checkout(params: {
    userId: string | null;
    payload: CheckoutInput;
    idempotencyKey?: string;
    isSignedInSession: boolean;
  }): Effect.Effect<CheckoutOutput, unknown>;
  getSavedCard(userId: string | null): Promise<GetSavedCardOutput>;
}

export interface EntitlementsMobilePurchaseLogicInterface {
  restoreIOSPurchase(userId: string | null): Promise<RestoreIOSPurchaseOutput>;
  syncMobilePurchase(userId: string | null): Promise<SyncMobilePurchaseOutput>;
}

export interface EntitlementsRevenueCatWebhookLogicInterface {
  process(event: RevenueCatWebhookEvent): Promise<void>;
}

export interface RevenueCatWebhookEvent {
  type: string;
  app_user_id?: string | null;
  original_app_user_id?: string | null;
  aliases?: string[] | null;
  product_id?: string | null;
  transaction_id?: string | null;
  store?: string | null;
  environment?: string | null;
}

export interface EntitlementsStripeWebhookLogicInterface {
  process(event: StripeWebhookEvent): Promise<string>;
}

export interface StripeWebhookEvent {
  id?: string;
  type?: string;
  data?: { object?: StripeWebhookResource };
}
