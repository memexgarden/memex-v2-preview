import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  PricingTableLogic,
  type PricingTableLogicDependencies,
} from "./pricing-table-logic";

const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/1";

/** The pricing table with the real background. Only the cloud service gives test answers. */
async function openPricingTable(
  checkoutNavigationMode: PricingTableLogicDependencies["checkoutNavigationMode"],
) {
  const app = await setupSharedReadApp();
  const { cloud, sql, first, bgModules } = app;
  cloud.setMockResponse("checkout", async () => ({
    status: "payment_link",
    checkoutUrl: CHECKOUT_URL,
  }));
  const paid = Promise.withResolvers<void>();
  const { logic } = await setupLogicTest(
    {},
    () =>
      new PricingTableLogic({
        services: app.uiServices,
        initialInputs: {
          checkoutNavigationMode,
          createCheckout: async ({ variantId }) => {
            const output = await bgModules.entitlements.checkout({ variantId });
            return output.status === "payment_link"
              ? { checkoutUrl: output.checkoutUrl }
              : {};
          },
          waitForCheckoutSuccess: () => paid.promise,
          getEntitlements: () => bgModules.entitlements.getFreshEntitlements(),
        },
      }),
  );
  return {
    logic,
    storePaidPlan: async () => {
      await sql.query(
        "update public.user_profiles set entitlements=$2 where id=$1",
        [
          first.user.id,
          JSON.stringify({
            currentPlanId: "lifetime",
            updatedAt: Date.now(),
          }),
        ],
      );
      paid.resolve();
    },
  };
}

const selectPlan = (logic: PricingTableLogic) =>
  logic.handlePlanSelect("lifetime", { variantId: "variant-1" });

it("opens the checkout in a new tab and waits for the paid plan", async () => {
  const { logic, storePaidPlan } = await openPricingTable("new-tab");
  const opened: unknown[] = [];
  window.open = (url) => {
    opened.push(url);
    return null;
  };
  const selected = selectPlan(logic);
  await storePaidPlan();
  await selected;

  expect(opened).toEqual([CHECKOUT_URL]);
  expect(logic.state).toMatchObject({
    checkoutState: "success",
    checkoutError: null,
    isCheckingEntitlements: false,
  });
}, 30000);

it("lets the person try again when the browser blocks the checkout page", async () => {
  const { logic } = await openPricingTable("same-tab");
  window.location.assign = () => {
    throw new Error("blocked");
  };
  await selectPlan(logic);

  expect(logic.state).toMatchObject({
    checkoutError: "blocked",
    isCreatingCheckout: false,
  });
}, 30000);
