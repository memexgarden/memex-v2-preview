import { expect, it } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { CheckoutRouteLogic } from "./checkout-route-logic";

const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/1";

/** The checkout page with the real background modules. Only the cloud service gives test answers. */
async function setupCheckoutPage({
  hash = "",
  signedIn = true,
  navigationFails = false,
} = {}) {
  const app = await setupSharedReadApp();
  if (!signedIn) {
    app.services.auth.getCurrentUser = async () => null;
  }
  const path = "/checkout?checkoutVariantId=plan-1";
  window.history.replaceState(null, "", path + hash);
  // The test browser must not open the page of the payment provider.
  const opened: string[] = [];
  window.location.assign = (url) => {
    if (navigationFails) throw new Error("blocked");
    opened.push(String(url));
  };
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () =>
      new CheckoutRouteLogic({
        bgModules: app.bgModules,
        initialInputs: { search: window.location.search },
      }),
  );
  return { ...app, logic, opened };
}

/** The close of a page cancels its initialization. */
const openPage = (logic: CheckoutRouteLogic) =>
  logic.initialize().catch((error: unknown) => {
    expect(error).toBeInstanceOf(InitializationCancelledError);
  });

const kinds = [
  {
    kind: "plan",
    hash: "",
    name: "checkout",
    answer: { status: "payment_link", checkoutUrl: CHECKOUT_URL },
  },
  {
    kind: "link",
    hash: "#link=token-1",
    name: "open-checkout-link",
    answer: { checkoutUrl: CHECKOUT_URL },
  },
];

it.each(kinds)("opens the checkout of a $kind", async (options) => {
  const { cloud, logic, opened } = await setupCheckoutPage(options);
  cloud.setMockResponse(options.name, options.answer);
  await logic.initialize();

  expect(logic.state.checkoutState).toBe("success");
  expect(opened).toEqual([CHECKOUT_URL]);
  expect(window.location.hash).toBe("");
});

it.each(kinds)(
  "finishes the checkout of a $kind after the page closes, without a navigation",
  async (options) => {
    const { cloud, logic, opened, capturedErrors } =
      await setupCheckoutPage(options);
    const calls = holdCloudCalls(cloud, options.name);
    const starting = openPage(logic);
    const call = await calls.next();
    const closing = logic.cleanup();
    call.reply.resolve(options.answer);
    await Promise.all([starting, closing]);

    expect(calls.calls).toHaveLength(1);
    expect(opened).toEqual([]);
    expect(capturedErrors).toEqual([]);
  },
);

it.each(kinds)(
  "reports a failed checkout of a $kind once after the page closes",
  async (options) => {
    const { cloud, logic, opened, capturedErrors } =
      await setupCheckoutPage(options);
    const calls = holdCloudCalls(cloud, options.name);
    const starting = openPage(logic);
    const call = await calls.next();
    const closing = logic.cleanup();
    call.reply.reject(new Error("offline"));
    await Promise.all([starting, closing]);

    await expect.poll(() => capturedErrors).toHaveLength(1);
    expect(opened).toEqual([]);
  },
);

it("reports an answer without a checkout page after the page closes", async () => {
  const { cloud, logic, capturedErrors } = await setupCheckoutPage();
  const calls = holdCloudCalls(cloud, "checkout");
  const starting = openPage(logic);
  const call = await calls.next();
  const closing = logic.cleanup();
  call.reply.resolve({ status: "payment_link" });
  await Promise.all([starting, closing]);

  await expect.poll(() => capturedErrors).toHaveLength(1);
});

it("sends a visitor without a session to the sign-in page", async () => {
  const { logic, opened } = await setupCheckoutPage({ signedIn: false });
  await logic.initialize();

  expect(opened).toEqual([expect.stringContaining("plan-1")]);
});

it("shows and reports a navigation that throws", async () => {
  const { cloud, logic, opened, capturedErrors } = await setupCheckoutPage({
    navigationFails: true,
  });
  cloud.setMockResponse(kinds[0].name, kinds[0].answer);
  await logic.initialize();

  expect(logic.state).toMatchObject({
    checkoutState: "error",
    checkoutError: "blocked",
  });
  expect(opened).toEqual([]);
  await expect.poll(() => capturedErrors).toHaveLength(1);
});
