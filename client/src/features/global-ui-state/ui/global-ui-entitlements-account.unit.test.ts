import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { BrowserUpgradeFlowService } from "@/features/entitlements/services/browser-upgrade-flow-service";
import {
  MOBILE_UPGRADE_RESULT_EVENT_TYPE,
  type UpgradeFlowResult,
} from "@/features/entitlements/types";
import {
  answerFromPhoneApp,
  openInPhoneApp,
} from "@/features/entitlements/utils/test-phone-app-bridge";
import {
  accountOf,
  serveContentSaves,
} from "./test-fixtures/content-save-server";
import { setupSharedReadApp } from "./test-fixtures/shared-read-app";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function buildEntitlement(
  updatedAt: number,
  usageBalancePaygMicros: number,
): UsageEntitlement {
  return {
    createdAt: 1,
    updatedAt,
    status: "active",
    usageBalancePaygMicros,
    usageBalanceSubscriptionMicros: 0,
  };
}

const EMPTY = buildEntitlement(1, 0);
const FIRST_ACCOUNT_CREDITS = buildEntitlement(5, 5_000_000);
const SECOND_ACCOUNT_CREDITS = buildEntitlement(2, 1_000_000);
const SECOND_ACCOUNT_PURCHASE = buildEntitlement(6, 9_000_000);
const PURCHASED: UpgradeFlowResult = {
  requestId: "purchase-1",
  source: "action-gate",
  status: "purchased",
};
const SYNC = "sync-mobile-purchase";

/** The real app and database. The doubles are the billing server and the store. */
async function setup() {
  const app = await setupSharedReadApp({ entitlements: EMPTY });
  const { globalLogic, modules, sql, first, second, switchTo } = app;
  const { calls, holdRequest } = serveContentSaves(app);
  const secondUser = {
    ...app.secondUser,
    entitlements: SECOND_ACCOUNT_CREDITS,
  };
  const setCredits = (userId: string, value: UsageEntitlement) =>
    sql.query(
      "update public.user_profiles set entitlements = $2 where id = $1",
      [userId, JSON.stringify(value)],
    );
  await setCredits(second.user.id, SECOND_ACCOUNT_CREDITS);
  const storedCredits = async (userId: string) => {
    const { rows } = await sql.query<{ entitlements: UsageEntitlement }>(
      "select entitlements from public.user_profiles where id = $1",
      [userId],
    );
    return rows[0].entitlements;
  };
  /** The server adds the synced credits to the account of the request. */
  const setSync = (outcome: string, entitlement: UsageEntitlement | null) =>
    app.cloud.setMockResponse(
      SYNC,
      async (_input: unknown, options: { accessToken: string }) => {
        if (entitlement)
          await setCredits(accountOf(options.accessToken), entitlement);
        return { outcome, entitlement };
      },
    );
  const switchAccount = async () => {
    await switchTo(second);
    await modules.auth.getCurrentUser();
    globalLogic.acceptAuthenticatedUser(secondUser);
  };
  const buyNatively = () => {
    app.uiServices.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => PURCHASED,
    };
  };
  const expectSecondAccountUntouched = async () => {
    expect(globalLogic.state.user?.id).toBe(second.user.id);
    expect(globalLogic.state.user?.entitlements).toEqual(
      SECOND_ACCOUNT_CREDITS,
    );
    expect(await modules.auth.getCachedCurrentUser()).toMatchObject({
      id: second.user.id,
      entitlements: SECOND_ACCOUNT_CREDITS,
    });
    expect(await storedCredits(second.user.id)).toEqual(SECOND_ACCOUNT_CREDITS);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  };
  return {
    globalLogic,
    auth: modules.auth,
    services: app.uiServices,
    capturedErrors: app.capturedErrors,
    firstId: first.user.id,
    secondId: second.user.id,
    secondUser,
    entitlementReads: vi.spyOn(app.storage.user, "getCurrentUserEntitlement"),
    setFirstAccountCredits: () =>
      setCredits(first.user.id, FIRST_ACCOUNT_CREDITS),
    storedCredits,
    setSync,
    switchAccount,
    buyNatively,
    expectSecondAccountUntouched,
    /** Holds the next credit read after the database answered. */
    holdCreditRead: () => app.holdNext("memex_get_current_user_entitlements"),
    holdSync: () => holdRequest(SYNC),
    syncCount: () => calls.filter((name) => name === SYNC).length,
  };
}

/** Fakes the waits of the app, but not the ones of the database. */
const fakeWaits = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

describe("global UI entitlements after an account change", () => {
  it("drops a credit refresh of the previous account", async () => {
    const t = await setup();
    await t.setFirstAccountCredits();
    const read = t.holdCreditRead();

    const refresh = t.globalLogic.refreshEntitlementsFromSourceOfTruth();
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    await read.reached;
    await t.switchAccount();
    read.release();

    await rejected;
    await t.expectSecondAccountUntouched();
  });

  it("stops polling for the credits of the previous account", async () => {
    const t = await setup();
    fakeWaits();

    const refresh = t.globalLogic.refreshEntitlementsFromSourceOfTruth({
      requireCredits: true,
      intervalMs: 100,
      timeoutMs: 1_000,
    });
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    await expect.poll(() => vi.getTimerCount()).toBeGreaterThan(0);
    await t.switchAccount();
    await vi.advanceTimersByTimeAsync(1_500);

    await rejected;
    expect(t.entitlementReads.mock.calls.map(([userId]) => userId)).toEqual([
      t.firstId,
    ]);
    await t.expectSecondAccountUntouched();
  });

  it("drops the cached credits of the previous account", async () => {
    const t = await setup();
    await t.setFirstAccountCredits();
    await t.auth.getCurrentUser();
    t.globalLogic.setUsageEntitlement(null);

    const refresh = t.globalLogic.refreshEntitlementsOnce();
    t.globalLogic.acceptAuthenticatedUser(t.secondUser);

    await expect(refresh).resolves.toEqual(SECOND_ACCOUNT_CREDITS);
    expect(t.globalLogic.state.user?.entitlements).toEqual(
      SECOND_ACCOUNT_CREDITS,
    );
  });

  it("drops the synced credits when the account changes during the purchase sync", async () => {
    const t = await setup();
    t.buyNatively();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    const sync = t.holdSync();

    const upgrade = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await sync.reached;
    await t.switchAccount();
    sync.release();

    await expect(upgrade).resolves.toEqual(PURCHASED);
    await t.expectSecondAccountUntouched();
  });

  it("closes the syncing overlay when the account changes while it polls", async () => {
    const t = await setup();
    t.buyNatively();
    t.setSync("transfer_pending", null);
    fakeWaits();

    const upgrade = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await expect
      .poll(() => t.globalLogic.fullScreenOverlayStore.getSnapshot())
      .toMatchObject({ type: "upgrade-status", props: { mode: "syncing" } });
    await t.switchAccount();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(upgrade).resolves.toEqual(PURCHASED);
    await t.expectSecondAccountUntouched();
  });

  it("closes the purchase result and allows nothing when the account changes", async () => {
    const t = await setup();
    t.buyNatively();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);

    const check = t.globalLogic.ensureCreditsOrPromptUpgrade({
      source: "action-gate",
    });
    await vi.waitFor(() =>
      expect(t.globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
        props: { mode: "success", usageBalanceMicrosTotal: 5_000_000 },
      }),
    );
    await t.switchAccount();

    await t.expectSecondAccountUntouched();
    await expect(check).resolves.toEqual({
      allowed: false,
      reason: "cancelled",
      upgradeResult: PURCHASED,
    });
  });

  it("keeps the purchase overlay of the next account open", async () => {
    const t = await setup();
    t.buyNatively();
    t.setSync("transfer_pending", null);
    const read = t.holdCreditRead();
    const firstUpgrade = t.globalLogic.requestUpgradeFlow({
      source: "action-gate",
    });
    await read.reached;
    await t.switchAccount();

    t.setSync("up_to_date", SECOND_ACCOUNT_PURCHASE);
    void t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    const { fullScreenOverlayStore } = t.globalLogic;
    await vi.waitFor(() =>
      expect(fullScreenOverlayStore.getSnapshot()).toMatchObject({
        type: "upgrade-status",
        props: { mode: "success", usageBalanceMicrosTotal: 9_000_000 },
      }),
    );
    const successOverlay = fullScreenOverlayStore.getSnapshot();
    read.release();

    await expect(firstUpgrade).resolves.toEqual(PURCHASED);
    expect(fullScreenOverlayStore.getSnapshot()).toBe(successOverlay);
    expect(await t.auth.getCachedCurrentUser()).toMatchObject({
      id: t.secondId,
      entitlements: SECOND_ACCOUNT_PURCHASE,
    });
    expect(await t.storedCredits(t.firstId)).toEqual(EMPTY);
  });

  it("starts a native purchase before an account is known", async () => {
    const { globalLogic, uiServices } = await setupSharedReadApp({
      signedOut: true,
    });
    const cancelled: UpgradeFlowResult = { ...PURCHASED, status: "cancelled" };
    uiServices.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => cancelled,
    };

    await expect(
      globalLogic.requestUpgradeFlow({ source: "settings" }),
    ).resolves.toEqual(cancelled);
  });

  it("gives the next account its own purchase and refuses the earlier action", async () => {
    const t = await setup();
    const purchases = [
      Promise.withResolvers<UpgradeFlowResult>(),
      Promise.withResolvers<UpgradeFlowResult>(),
      Promise.withResolvers<UpgradeFlowResult>(),
    ];
    const buyers: Array<string | undefined> = [];
    t.services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: ({ userId }) => {
        buyers.push(userId);
        return purchases[buyers.length - 1].promise;
      },
    };

    const firstAction = t.globalLogic.ensureCreditsOrPromptUpgrade({
      source: "action-gate",
    });
    await t.switchAccount();
    const secondUpgrade = t.globalLogic.requestUpgradeFlow({
      source: "settings",
    });
    expect(buyers).toEqual([t.firstId, t.secondId]);

    purchases[0].resolve(PURCHASED);
    await expect(firstAction).resolves.toMatchObject({ allowed: false });
    expect(t.syncCount()).toBe(0);
    await t.expectSecondAccountUntouched();

    // The phone app opens one store sheet for all requests that it gets, so
    // both callers of the account get the answer to its newest request.
    const newest = t.globalLogic.requestUpgradeFlow({ source: "settings" });
    expect(buyers).toEqual([t.firstId, t.secondId, t.secondId]);
    const cancelled: UpgradeFlowResult = {
      requestId: "purchase-3",
      source: "settings",
      status: "cancelled",
    };
    purchases[2].resolve(cancelled);
    await expect(Promise.all([secondUpgrade, newest])).resolves.toEqual([
      cancelled,
      cancelled,
    ]);
  });
});

describe("a purchase that the phone app answers late or never", () => {
  async function setupInPhoneApp() {
    const t = await setup();
    t.services.upgradeFlow = new BrowserUpgradeFlowService({
      isMobileAppWebView: () => true,
    });
    const app = openInPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE);
    const waitForRequests = (count: number) =>
      vi.waitFor(() => expect(app.messages).toHaveLength(count));
    const answer = (request: number, status: string, error?: string) =>
      answerFromPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE, {
        requestId: app.messages[request].requestId,
        source: "action-gate",
        status,
        ...(error ? { error } : {}),
      });
    const closeSuccessOverlay = async () => {
      const { fullScreenOverlayStore } = t.globalLogic;
      await vi.waitFor(() =>
        expect(fullScreenOverlayStore.getSnapshot()).toMatchObject({
          type: "upgrade-status",
          props: { mode: "success" },
        }),
      );
      const { props } = fullScreenOverlayStore.getSnapshot() as {
        props: unknown;
      };
      (props as { onClose: () => void }).onClose();
    };
    return {
      ...t,
      app,
      waitForRequests,
      answer,
      closeSuccessOverlay,
    };
  }

  it("lets the user buy again when no answer came", async () => {
    const t = await setupInPhoneApp();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    const unanswered = t.globalLogic.requestUpgradeFlow({
      source: "action-gate",
    });
    await t.waitForRequests(1);

    const retry = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await t.waitForRequests(2);
    t.answer(1, "purchased");
    await t.closeSuccessOverlay();

    await expect(Promise.all([unanswered, retry])).resolves.toMatchObject([
      { requestId: t.app.messages[1].requestId, status: "purchased" },
      { requestId: t.app.messages[1].requestId, status: "purchased" },
    ]);
    expect(t.globalLogic.state.user?.entitlements).toEqual(
      FIRST_ACCOUNT_CREDITS,
    );
    expect(t.app.listenerCount()).toBe(0);
  });

  it("adds the credits of an earlier request without an end of the later one", async () => {
    const t = await setupInPhoneApp();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    void t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await t.waitForRequests(1);
    let isLaterDone = false;
    const later = t.globalLogic
      .requestUpgradeFlow({ source: "action-gate" })
      .finally(() => {
        isLaterDone = true;
      });
    await t.waitForRequests(2);

    t.answer(0, "purchased");
    await vi.waitFor(() =>
      expect(t.globalLogic.state.user?.entitlements).toEqual(
        FIRST_ACCOUNT_CREDITS,
      ),
    );
    expect(isLaterDone).toBe(false);
    expect(t.globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();

    t.answer(1, "cancelled");
    await expect(later).resolves.toMatchObject({ status: "cancelled" });
    expect(t.app.listenerCount()).toBe(0);
  });

  it("shows one result when the phone app answers both requests with one purchase", async () => {
    const t = await setupInPhoneApp();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    const purchases = Promise.all([
      t.globalLogic.requestUpgradeFlow({ source: "action-gate" }),
      t
        .waitForRequests(1)
        .then(() =>
          t.globalLogic.requestUpgradeFlow({ source: "action-gate" }),
        ),
    ]);
    await t.waitForRequests(2);

    t.answer(0, "purchased");
    t.answer(1, "purchased");
    await t.closeSuccessOverlay();

    await expect(purchases).resolves.toMatchObject([
      { status: "purchased" },
      { status: "purchased" },
    ]);
    await vi.waitFor(() => expect(t.syncCount()).toBe(2));
    // The one overlay is closed or in its closing animation.
    const overlay = t.globalLogic.fullScreenOverlayStore.getSnapshot();
    expect(overlay?.closing ?? true).toBe(true);
    expect(t.app.listenerCount()).toBe(0);
  });

  it("does not open the store again while the paid credits load", async () => {
    const t = await setupInPhoneApp();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    const sync = t.holdSync();
    const purchase = t.globalLogic.requestUpgradeFlow({
      source: "action-gate",
    });
    await t.waitForRequests(1);
    t.answer(0, "purchased");
    await sync.reached;

    const joined = t.globalLogic.requestUpgradeFlow({ source: "settings" });
    sync.release();
    await t.closeSuccessOverlay();

    const results = await Promise.all([purchase, joined]);
    expect(results[1]).toEqual(results[0]);
    expect(t.app.messages).toHaveLength(1);
    expect(t.syncCount()).toBe(1);
  });

  it("adds the credits after the view that asked has closed", async () => {
    const t = await setupInPhoneApp();
    t.setSync("transfer_pending", null);
    const view = new AbortController();
    const purchase = t.globalLogic.requestUpgradeFlow({
      source: "memex-menu-add-credits",
      showResultOverlay: false,
      signal: view.signal,
    });
    await t.waitForRequests(1);
    view.abort();
    await expect(purchase).rejects.toThrow();

    await t.setFirstAccountCredits();
    await t.auth.getCurrentUser();
    t.answer(0, "purchased");

    await vi.waitFor(() =>
      expect(t.globalLogic.state.user?.entitlements).toEqual(
        FIRST_ACCOUNT_CREDITS,
      ),
    );
    expect(t.globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
    expect(t.app.listenerCount()).toBe(0);
    expect(t.syncCount()).toBe(1);
  });

  it("reports one time that a purchase failed after its view closed", async () => {
    const t = await setupInPhoneApp();
    const view = new AbortController();
    const purchase = t.globalLogic.requestUpgradeFlow({
      source: "memex-menu-add-credits",
      showResultOverlay: false,
      signal: view.signal,
    });
    await t.waitForRequests(1);
    view.abort();
    await expect(purchase).rejects.toThrow();

    t.answer(0, "error", "The App Store is not available");

    await vi.waitFor(() => expect(t.capturedErrors).toHaveLength(1));
    expect(t.capturedErrors[0]).toMatchObject({
      error: { message: "The App Store is not available" },
    });
  });

  it("reports the failure of a purchase that the next account replaced", async () => {
    const t = await setupInPhoneApp();
    const first = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await t.waitForRequests(1);
    await t.switchAccount();
    const second = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await t.waitForRequests(2);
    await expect(first).resolves.toMatchObject({ status: "cancelled" });

    t.answer(0, "error", "The App Store is not available");
    await vi.waitFor(() => expect(t.capturedErrors).toHaveLength(1));
    expect(t.capturedErrors[0]).toMatchObject({
      error: { message: "The App Store is not available" },
    });

    t.answer(1, "cancelled");
    await expect(second).resolves.toMatchObject({ status: "cancelled" });
    expect(t.capturedErrors).toHaveLength(1);
    await t.expectSecondAccountUntouched();
  });

  it("does not touch the next account when the answer comes after the view closed", async () => {
    const t = await setupInPhoneApp();
    t.setSync("up_to_date", FIRST_ACCOUNT_CREDITS);
    const view = new AbortController();
    const purchase = t.globalLogic.requestUpgradeFlow({
      source: "memex-menu-add-credits",
      showResultOverlay: false,
      signal: view.signal,
    });
    await t.waitForRequests(1);
    view.abort();
    await expect(purchase).rejects.toThrow();
    await t.switchAccount();

    t.answer(0, "purchased");
    await vi.waitFor(() => expect(t.app.listenerCount()).toBe(0));

    expect(t.syncCount()).toBe(0);
    await t.expectSecondAccountUntouched();
  });
});
