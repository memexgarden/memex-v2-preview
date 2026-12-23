import { expect, it, onTestFinished, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AddCreditsLogic } from "./add-credits-logic";

const CARD = { brand: "visa", last4: "4242" };
const PAID: UsageEntitlement = {
  createdAt: 1,
  updatedAt: 1,
  status: "active",
  usageBalancePaygMicros: 5_000_000,
};

/** The credit packs of the first of two accounts. Only the payment functions of the server are doubles. */
async function openPacks({ card }: { card: typeof CARD | null }) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, cloud } = app;
  cloud.setMockResponse("get-saved-card", { card });
  const tab = { closed: false, close: vi.fn(), location: {} };
  const logic = new AddCreditsLogic({
    services: app.uiServices,
    bgModules,
    globalLogic,
    window: { open: vi.fn(() => tab) } as never,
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
  const page = await openPacks({ card: null });
  const links = holdCloudCalls(page.cloud, "checkout");
  page.choosePack();
  const { reply } = await links.next();

  await page.signInSecond();
  reply.resolve({
    status: "payment_link",
    checkoutUrl: "https://checkout.example/session",
  });
  await expect.poll(() => page.logic.state.step).toBe("packs");

  expect(page.tab.close).toHaveBeenCalledTimes(1);
  expect(page.tab.location).toEqual({});
}, 30000);

it("does not show the next account a payment that the previous account waits for", async () => {
  const page = await openPacks({ card: null });
  page.cloud.setMockResponse("checkout", {
    status: "payment_link",
    checkoutUrl: "https://checkout.example/session",
  });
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
