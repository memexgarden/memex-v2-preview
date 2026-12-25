import { XCredentialStatusLogic } from "~/features/twitter/logic/x-credential-status-logic";
import { ContentBillingLogic } from "~/features/entitlements/logic/content-billing-logic";
import {
  hasUsageBalanceToStartStep,
  resolveBillingUserIdForEntity,
} from "~/features/entitlements/utils/content-billing";
import type { ContentBillingWorkflow as ContentBillingMethods } from "~/features/entitlements/types";
import type {
  BackendLogicProps,
  ContentBillingWorkflow,
} from "../handlers/types";
import { PROCESSING_INSUFFICIENT_CREDITS_MESSAGE } from "../../entitlements/types";

export function createContentBillingLogic({
  storage,
  users,
  selfHosted,
}: Pick<BackendLogicProps<"twitterCredentials">, "storage"> & {
  users: ConstructorParameters<typeof ContentBillingLogic>[0]["users"];
  selfHosted: boolean;
}): ContentBillingLogic {
  return new ContentBillingLogic({
    storage: {},
    services: {},
    users,
    xCredentials: new XCredentialStatusLogic({
      storage: { twitterCredentials: storage.twitterCredentials },
    }),
    selfHosted,
  });
}

export function createContentBillingWorkflow(
  contentBilling: ContentBillingMethods,
): ContentBillingWorkflow {
  return {
    chargeUsageBalance: (params) => contentBilling.chargeUsageBalance(params),
    getTotalRemainingUsageBalanceMicros: (userId, options) =>
      contentBilling.getTotalRemainingUsageBalanceMicros(userId, options),
    assertCanStartSaveStep: (userId, requiredUsageMicros) =>
      contentBilling.assertCanStartSaveStep(userId, requiredUsageMicros),
    getMaxBillablePdfPages: (userId) =>
      contentBilling.getMaxBillablePdfPages(userId),
    resolveLibrarySaveChargeMicros: (params) =>
      contentBilling.resolveLibrarySaveChargeMicros(params),
    hasUsageBalanceToStartStep,
    PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
    resolveBillingUserIdForEntity,
  };
}
