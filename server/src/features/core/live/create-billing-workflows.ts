import {
  getOnboardingOfferDiscountCode,
  ONBOARDING_OFFER_COUPON_IDS,
} from "~/features/entitlements/logic/entitlements-checkout-logic";
import { EntitlementsRevenueCatWebhookLogic } from "~/features/entitlements/logic/entitlements-revenue-cat-webhook-logic";
import { EntitlementsStripeWebhookLogic } from "~/features/entitlements/logic/entitlements-stripe-webhook-logic";
import { ModelCreditTopUpsLogic } from "~/features/entitlements/logic/model-credit-top-ups-logic";
import { readStripeModelCreditMetadata } from "~/features/entitlements/utils/stripe-model-credit-metadata";
import { getEnv } from "~/features/core/utils/env";
import type { BillingCatalogConfig } from "~/features/entitlements/utils/billing-catalog";
import type { UsersAccountLogic } from "~/features/users/types";
import type { EntitlementsFunctionWorkflowDeps } from "../handlers/entitlements-workflow-types";
import type { BackendLogicProps } from "../handlers/types";

export function createOnboardingOfferWorkflow({
  isProductionApp,
}: Pick<
  BillingCatalogConfig,
  "isProductionApp"
>): EntitlementsFunctionWorkflowDeps["onboardingOfferWorkflow"] {
  const couponIds = {
    dev:
      getEnv("STRIPE_ONBOARDING_OFFER_COUPON_ID_DEV") ||
      ONBOARDING_OFFER_COUPON_IDS.dev,
    prod:
      getEnv("STRIPE_ONBOARDING_OFFER_COUPON_ID_PROD") ||
      ONBOARDING_OFFER_COUPON_IDS.prod,
  };

  return {
    getOnboardingOfferDiscountCode: (params) =>
      getOnboardingOfferDiscountCode(params, {
        isProductionApp,
        couponIds,
      }),
  };
}

export function createRevenueCatWebhookWorkflow({
  storage,
  users,
  isProductionApp,
}: Pick<BackendLogicProps<"entitlements">, "storage"> &
  Pick<BillingCatalogConfig, "isProductionApp"> & {
    users: Pick<UsersAccountLogic, "getUser">;
  }): EntitlementsFunctionWorkflowDeps["revenueCatWebhookWorkflow"] {
  return {
    expectedToken: getEnv("REVENUECAT_WEBHOOK_AUTH_TOKEN").trim(),
    logic: new EntitlementsRevenueCatWebhookLogic({
      storage,
      services: {},
      users,
      allowSandboxPurchases:
        !isProductionApp &&
        getEnv("REVENUECAT_ALLOW_SANDBOX_PURCHASES") === "true",
    }),
  };
}

export function createStripeWebhookWorkflow({
  storage,
  services,
  users,
  stripePriceIds,
}: BackendLogicProps<"entitlements", "stripe"> &
  Pick<BillingCatalogConfig, "stripePriceIds"> & {
    users: Pick<UsersAccountLogic, "getEntitlement">;
  }): EntitlementsFunctionWorkflowDeps["stripeWebhookWorkflow"] {
  const modelCreditTopUps = new ModelCreditTopUpsLogic({
    storage: { entitlements: storage.entitlements },
    services,
  });
  const stripeWebhook = new EntitlementsStripeWebhookLogic({
    storage: {
      entitlements: storage.entitlements,
    },
    services,
    users,
    stripePriceIds,
    handleModelCreditStripeEvent: ({ eventId, eventType, resource }) => {
      const { metadata, ...payment } = resource;
      return modelCreditTopUps.handleModelCreditStripeEvent({
        eventId,
        eventType,
        resource: payment,
        metadata: readStripeModelCreditMetadata({
          eventType,
          metadata,
        }),
      });
    },
  });

  return {
    webhookSecret: getEnv("STRIPE_WEBHOOK_SECRET"),
    logic: stripeWebhook,
  };
}
