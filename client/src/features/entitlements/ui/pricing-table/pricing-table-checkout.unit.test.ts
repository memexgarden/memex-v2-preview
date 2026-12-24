import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PricingTableLogic } from "./pricing-table-logic";

/** The pricing table with the real background. Only the cloud service gives test answers. */
async function openPricingTable() {
  const app = await setupSharedReadApp();
  const { cloud, sql, first, bgModules } = app;
  cloud.setMockResponse("checkout", async () => ({
    status: "payment_link",
    checkoutUrl: "https://checkout.stripe.com/c/pay/1",
  }));
  const paid = Promise.withResolvers<void>();
  const { logic } = await setupLogicTest(
    {},
    () =>
      new PricingTableLogic({
        services: app.uiServices,
        initialInputs: {
          checkoutNavigationMode: "new-tab",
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
    failPaymentWait: () => paid.reject(new Error("The payment page closed")),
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

it("shows the paid plan after a checkout in a new tab", async () => {
  const { logic, storePaidPlan } = await openPricingTable();
  const selected = selectPlan(logic);
  await storePaidPlan();
  await selected;

  expect(logic.state).toMatchObject({
    checkoutState: "success",
    checkoutError: null,
    isCheckingEntitlements: false,
  });
}, 30000);

it("lets the person try again when the wait for the payment fails", async () => {
  const { logic, failPaymentWait } = await openPricingTable();
  const selected = selectPlan(logic);
  failPaymentWait();
  await selected;

  expect(logic.state).toMatchObject({
    checkoutError: "The payment page closed",
    isCreatingCheckout: false,
    isCheckingEntitlements: false,
  });
}, 30000);
