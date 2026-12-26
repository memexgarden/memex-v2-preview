import { expect, it, onTestFinished, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AddCreditsLogic } from "./add-credits-logic";

const BALANCE_READ = "memex_get_current_user_entitlements";
const CARD = { brand: "visa", last4: "4242" };
const PAID: UsageEntitlement = {
  createdAt: 1,
  updatedAt: 1,
  status: "active",
  usageBalancePaygMicros: 5_000_000,
};
const PAYMENT_PAGE = {
  status: "payment_link",
  checkoutUrl: "https://checkout.example/session",
};
/** The host environment that the mobile app gives to its web view. */
const MOBILE_APP: HostEnvironment = {
  presentation: "touch",
  deviceType: "phone",
  capabilities: {
    nativeShell: true,
    nativeOAuth: true,
    nativePurchases: true,
    nativeRestorePurchases: true,
    nativeShare: true,
    nativeBrowser: true,
  },
};

/** The credit packs of the first of two accounts. Only the payment functions of the server and the app store are doubles. */
async function openPacks({
  card = null,
  isMobileApp = false,
}: { card?: typeof CARD | null; isMobileApp?: boolean } = {}) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, cloud } = app;
  cloud.setMockResponse("get-saved-card", { card });
  if (isMobileApp) {
    Object.assign(app.uiServices.upgradeFlow, {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => ({ status: "purchased" }),
    });
  }
  const tab = { closed: false, close: vi.fn(), location: {} };
  const logic = new AddCreditsLogic({
    services: app.uiServices,
    bgModules,
    globalLogic,
    window: {
      open: vi.fn(() => tab),
      ...(isMobileApp ? { __memexHostEnvironment: MOBILE_APP } : {}),
    } as never,
    initialInputs: {},
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return {
    ...app,
    logic,
    tab,
    choosePack: () => logic.selectPack(logic.state.packs[0].planId),
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    setBalance: (userId: string, balance: UsageEntitlement) =>
      app.sql.query(
        "update public.user_profiles set entitlements = $2::jsonb where id = $1",
        [userId, JSON.stringify(balance)],
      ),
  };
}

it("does not give the next account the credits of a saved card payment", async () => {
  const page = await openPacks({ card: CARD });
  const payments = holdCloudCalls(page.cloud, "checkout");
  page.choosePack();
  await expect.poll(() => page.logic.state.step).toBe("confirm");
  const purchase = page.logic.confirmPurchase();
  const { reply } = await payments.next();

  await page.signInSecond();
  reply.resolve({ status: "succeeded", entitlement: PAID });
  await purchase;

  expect(page.globalLogic.state.user?.id).toBe(page.secondUser.id);
  expect(page.globalLogic.state.user?.entitlements).toBeUndefined();
  expect(page.logic.state).toMatchObject({
    step: "packs",
    usageBalanceMicros: null,
  });
}, 30000);

it("does not offer the next account the saved card of the previous account", async () => {
  const page = await openPacks({ card: CARD });
  const reads = holdCloudCalls(page.cloud, "get-saved-card");
  page.choosePack();
  const { reply } = await reads.next();

  await page.signInSecond();
  reply.resolve({ card: CARD });
  await expect.poll(() => page.logic.state.purchaseState).toBe("success");

  expect(page.logic.state).toMatchObject({ step: "packs", savedCard: null });
}, 30000);

it("closes the payment tab that loads for the previous account", async () => {
  const page = await openPacks();
  const links = holdCloudCalls(page.cloud, "checkout");
  page.choosePack();
  const { reply } = await links.next();

  await page.signInSecond();
  reply.resolve(PAYMENT_PAGE);
  await expect.poll(() => page.logic.state.step).toBe("packs");

  expect(page.tab.close).toHaveBeenCalledTimes(1);
  expect(page.tab.location).toEqual({});
}, 30000);

it("does not show the next account a payment that the previous account waits for", async () => {
  const page = await openPacks();
  page.cloud.setMockResponse("checkout", PAYMENT_PAGE);
  await page.setBalance(page.secondUser.id, PAID);
  page.choosePack();
  await expect
    .poll(() => page.tab.location)
    .toMatchObject({
      href: "https://checkout.example/session",
    });

  await page.signInSecond();
  await expect
    .poll(() => page.logic.state.step, { timeout: 5_000 })
    .not.toBe("waiting");

  expect(page.logic.state).toMatchObject({
    step: "packs",
    usageBalanceMicros: null,
  });
}, 30000);

it("does not show the next account the payment page of a saved card payment", async () => {
  const page = await openPacks({ card: CARD });
  const payments = holdCloudCalls(page.cloud, "checkout");
  page.choosePack();
  await expect.poll(() => page.logic.state.step).toBe("confirm");
  const purchase = page.logic.confirmPurchase();
  const { reply } = await payments.next();

  await page.signInSecond();
  reply.resolve({ ...PAYMENT_PAGE, reason: "The bank asks for a check." });
  await purchase;

  expect(page.logic.state).toMatchObject({
    step: "packs",
    checkoutUrl: null,
    checkoutReason: null,
  });
}, 30000);

const PAYMENTS = [
  ["payment", false],
  ["purchase", true],
] as const;

it.each(PAYMENTS)(
  "does not give the next account the balance that a %s reads",
  async (_name, isMobileApp) => {
    const page = await openPacks({ isMobileApp });
    page.cloud.setMockResponse("checkout", PAYMENT_PAGE);
    await page.setBalance(page.firstUser.id, PAID);
    const read = page.holdNext(BALANCE_READ);
    page.choosePack();
    await read.reached;

    await page.signInSecond();
    read.release();
    await expect.poll(() => page.logic.state.step).toBe("packs");

    expect(page.globalLogic.state.user?.id).toBe(page.secondUser.id);
    expect(page.globalLogic.state.user?.entitlements).toBeUndefined();
    expect(page.logic.state.usageBalanceMicros).toBeNull();
    expect(page.capturedErrors).toEqual([]);
  },
  30000,
);

it.each(PAYMENTS)(
  "reports one time that the balance of a %s cannot be stored",
  async (name, isMobileApp) => {
    const page = await openPacks({ isMobileApp });
    page.cloud.setMockResponse("checkout", PAYMENT_PAGE);
    await page.switchTo(page.first);
    await page.bgModules.auth.getCurrentUser();
    await page.setBalance(page.firstUser.id, PAID);
    vi.spyOn(page.webExtAPIs.storage.local, "set").mockRejectedValue(
      new Error("storage failed"),
    );
    page.choosePack();
    await expect
      .poll(() => page.logic.state.purchaseState, { timeout: 10_000 })
      .toBe("error");

    expect(page.logic.state).toMatchObject({
      step: "packs",
      purchaseError: `Your ${name} went through, but we could not load your new credits. They will appear shortly.`,
    });
    expect(page.capturedErrors).toHaveLength(1);
  },
  30000,
);

it("does not show the next account a store purchase that failed", async () => {
  const page = await openPacks({ isMobileApp: true });
  const answer = Promise.withResolvers<{ status: string; error: string }>();
  Object.assign(page.uiServices.upgradeFlow, {
    requestUpgradeFlow: () => answer.promise,
  });
  page.choosePack();
  expect(page.logic.state.step).toBe("waiting");

  await page.signInSecond();
  answer.resolve({ status: "error", error: "The store is not available" });
  await expect.poll(() => page.logic.state.step).toBe("packs");

  expect(page.logic.state.purchaseError).toBeNull();
  expect(page.capturedErrors).toHaveLength(1);
}, 30000);

it("closes the tab and shows the packs when the payment page cannot open", async () => {
  const page = await openPacks();
  page.cloud.setMockResponse("checkout", () =>
    Promise.reject(new Error("offline")),
  );
  page.choosePack();
  await expect.poll(() => page.logic.state.purchaseState).toBe("error");

  expect(page.tab.close).toHaveBeenCalledTimes(1);
  expect(page.capturedErrors).toHaveLength(1);
  expect(page.logic.state).toMatchObject({
    step: "packs",
    purchaseError: "Could not open the payment page. Please try again.",
  });
}, 30000);

it("closes the tab when the view closes before the payment page is ready", async () => {
  const page = await openPacks();
  const links = holdCloudCalls(page.cloud, "checkout");
  page.choosePack();
  const { reply } = await links.next();

  const closed = page.logic.cleanup();
  reply.resolve(PAYMENT_PAGE);
  await closed;

  await expect.poll(() => page.tab.close.mock.calls.length).toBe(1);
  expect(page.tab.location).toEqual({});
}, 30000);
