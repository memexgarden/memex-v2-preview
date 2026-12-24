import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MarketingPricingLogic } from "./marketing-pricing-logic";

const PLAN = { currentPlanId: "lifetime", updatedAt: 1_000 };

/** The website pricing with the real sign-in and plan storage. */
async function openWebsitePricing() {
  const app = await setupSharedReadApp();
  const { sql, first, services, bgModules, uiServices } = app;
  await sql.query(
    "update public.user_profiles set entitlements=$2 where id=$1",
    [first.user.id, JSON.stringify(PLAN)],
  );
  const { logic } = await setupLogicTest(
    {},
    () =>
      new MarketingPricingLogic({
        auth: { getCurrentAuthUser: () => services.auth.getCurrentUser() },
        supportChat: {
          prepare: async () => null,
          toggle: async () => undefined,
          notifyUnavailable: () => undefined,
        },
        services: uiServices,
        initialInputs: {
          getAuthenticatedEntitlements: () =>
            bgModules.entitlements.getFreshEntitlements(),
        },
      }),
  );
  return { ...app, logic };
}

it("reads the plan only for a signed-in visitor", async () => {
  const { logic, services } = await openWebsitePricing();
  await expect(logic.handleGetEntitlements()).resolves.toMatchObject(PLAN);

  services.auth.getCurrentUser = async () => null;
  await expect(logic.handleGetEntitlements()).resolves.toBeNull();
}, 30000);

it("gives a failed plan read to the caller and can read again", async () => {
  const { logic, holdNext } = await openWebsitePricing();
  const read = holdNext("memex_get_current_user_entitlements");
  const failed = logic.handleGetEntitlements();
  await read.reached;
  read.fail(new Error("offline"));
  await expect(failed).rejects.toThrow("offline");

  await expect(logic.handleGetEntitlements()).resolves.toMatchObject(PLAN);
}, 30000);
