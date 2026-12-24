import { EntitlementsCheckoutLogic } from "../../entitlements/logic/entitlements-checkout-logic";
import type { UsersAccountLogic } from "../../users/types";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { getEnv } from "../utils/env";
import type { EntitlementsFunctionWorkflowDeps } from "../handlers/entitlements-workflow-types";
import type { BackendLogicProps } from "../handlers/types";
import type { BillingCatalogConfig } from "../../entitlements/types";

export function createCheckoutWorkflow(deps: {
  storage: BackendLogicProps<"entitlements", "stripe">["storage"];
  services: BackendLogicProps<"entitlements", "stripe">["services"];
  users: Pick<UsersAccountLogic, "getUserEffect" | "getEntitlement">;
  catalog: BillingCatalogConfig;
  webAppOrigin: string;
}): EntitlementsFunctionWorkflowDeps["checkoutWorkflow"] {
  const logic = new EntitlementsCheckoutLogic({
    storage: deps.storage,
    services: deps.services,
    users: deps.users,
    catalog: deps.catalog,
    checkoutLink: {
      signingKey: getEnv("CHECKOUT_LINK_SIGNING_KEY").trim(),
      webAppOrigin: deps.webAppOrigin,
    },
  });

  return {
    checkout: (params) => runBoundaryEffect(logic.checkout(params)),
    openCheckoutLink: (token) =>
      runBoundaryEffect(logic.openCheckoutLink(token)),
    getSavedCard: (userId) => logic.getSavedCard(userId),
  };
}
