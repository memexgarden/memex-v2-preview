// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import {
  EntitlementsBackgroundLogic,
  type Deps as EntitlementsDeps,
} from "@/features/entitlements/logic/entitlements-background-logic";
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
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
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
const secondUser = buildTestUser({
  id: "user-2",
  entitlements: SECOND_ACCOUNT_CREDITS,
});
const PURCHASED: UpgradeFlowResult = {
  requestId: "purchase-1",
  source: "action-gate",
  status: "purchased",
};
const SYNC = "sync-mobile-purchase";

/** The real UI, auth and entitlements Logic; the fakes are outside services. */
async function setup() {
  const firstUser = buildTestUser({ entitlements: EMPTY });
  const background = createAuthBackground({
    signedInAs: authUser(firstUser.id),
    users: [firstUser, secondUser],
  });
  const entitlements = new EntitlementsBackgroundLogic({
    ...background.deps,
    getCachedCurrentUser: () => background.logic.getCachedCurrentUser(),
  } as unknown as EntitlementsDeps);
  const { globalLogic, services, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: firstUser,
      modules: {
        auth: background.logic,
        entitlements,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
        onboarding: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  /** What the server has for the first account from now on. */
  const setFirstAccountCredits = (value: UsageEntitlement) =>
    background.users.set("user-1", { ...firstUser, entitlements: value });
  const switchAccount = async () => {
    background.server.authUser = authUser(secondUser.id);
    await background.logic.getCurrentUser();
    globalLogic.acceptAuthenticatedUser(secondUser);
  };
  const buyNatively = () => {
    services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => PURCHASED,
    };
  };
  const expectSecondAccountUntouched = () => {
    expect(globalLogic.state.user?.id).toBe("user-2");
    expect(globalLogic.state.user?.entitlements).toEqual(
      SECOND_ACCOUNT_CREDITS,
    );
    expect(background.cachedUser()).toMatchObject({
      id: "user-2",
      entitlements: SECOND_ACCOUNT_CREDITS,
    });
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  };
  return {
    background,
    globalLogic,
    services,
    capturedErrors,
    setFirstAccountCredits,
    switchAccount,
    buyNatively,
    expectSecondAccountUntouched,
  };
}

const waitForCall = (trace: string[], name: string) =>
  vi.waitFor(() =>
    expect(trace.some((entry) => entry.startsWith(name))).toBe(true),
  );

describe("global UI entitlements after an account change", () => {
  it("drops a credit refresh of the previous account", async () => {
    const t = await setup();
    t.setFirstAccountCredits(FIRST_ACCOUNT_CREDITS);
    const releaseRead = t.background.hold("user.entitlement");

    const refresh = t.globalLogic.refreshEntitlementsFromSourceOfTruth();
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    await waitForCall(t.background.trace, "user.entitlement user-1");
    await t.switchAccount();
    releaseRead();

    await rejected;
    t.expectSecondAccountUntouched();
  });

  it("stops polling for the credits of the previous account", async () => {
    const t = await setup();
    vi.useFakeTimers();

    const refresh = t.globalLogic.refreshEntitlementsFromSourceOfTruth({
      requireCredits: true,
      intervalMs: 100,
      timeoutMs: 1_000,
    });
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    await vi.advanceTimersByTimeAsync(50);
    await t.switchAccount();
    await vi.advanceTimersByTimeAsync(1_500);

    await rejected;
    expect(
      t.background.trace.filter((entry) =>
        entry.startsWith("user.entitlement"),
      ),
    ).toEqual(["user.entitlement user-1"]);
    t.expectSecondAccountUntouched();
  });

  it("drops the cached credits of the previous account", async () => {
    const t = await setup();
    t.setFirstAccountCredits(FIRST_ACCOUNT_CREDITS);
    await t.background.logic.getCurrentUser();
    t.globalLogic.setUsageEntitlement(null);

    const refresh = t.globalLogic.refreshEntitlementsOnce();
    t.globalLogic.acceptAuthenticatedUser(secondUser);

    await expect(refresh).resolves.toEqual(SECOND_ACCOUNT_CREDITS);
    expect(t.globalLogic.state.user?.entitlements).toEqual(
      SECOND_ACCOUNT_CREDITS,
    );
  });

  it("drops the synced credits when the account changes during the purchase sync", async () => {
    const t = await setup();
    t.buyNatively();
    t.background.server.functionResults[SYNC] = {
      outcome: "up_to_date",
      entitlement: FIRST_ACCOUNT_CREDITS,
    };
    const releaseSync = t.background.hold(`function.${SYNC}`);

    const upgrade = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await waitForCall(t.background.trace, `function.${SYNC}`);
    await t.switchAccount();
    releaseSync();

    await expect(upgrade).resolves.toEqual(PURCHASED);
    t.expectSecondAccountUntouched();
  });

  it("closes the syncing overlay when the account changes while it polls", async () => {
    const t = await setup();
    t.buyNatively();
    t.background.server.functionResults[SYNC] = {
      outcome: "transfer_pending",
      entitlement: null,
    };
    vi.useFakeTimers();

    const upgrade = t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await vi.advanceTimersByTimeAsync(100);
    expect(t.globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "upgrade-status",
      props: { mode: "syncing" },
    });
    await t.switchAccount();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(upgrade).resolves.toEqual(PURCHASED);
    t.expectSecondAccountUntouched();
  });

  it("keeps the purchase overlay of the next account open", async () => {
    const t = await setup();
    t.buyNatively();
    t.background.server.functionResults[SYNC] = {
      outcome: "transfer_pending",
      entitlement: null,
    };
    const releaseRead = t.background.hold("user.entitlement");
    const firstUpgrade = t.globalLogic.requestUpgradeFlow({
      source: "action-gate",
    });
    await waitForCall(t.background.trace, "user.entitlement user-1");
    await t.switchAccount();

    t.background.server.functionResults[SYNC] = {
      outcome: "up_to_date",
      entitlement: SECOND_ACCOUNT_PURCHASE,
    };
    void t.globalLogic.requestUpgradeFlow({ source: "action-gate" });
    const { fullScreenOverlayStore } = t.globalLogic;
    await vi.waitFor(() =>
      expect(fullScreenOverlayStore.getSnapshot()).toMatchObject({
        type: "upgrade-status",
        props: { mode: "success", usageBalanceMicrosTotal: 9_000_000 },
      }),
    );
    const successOverlay = fullScreenOverlayStore.getSnapshot();
    releaseRead();

    await expect(firstUpgrade).resolves.toEqual(PURCHASED);
    expect(fullScreenOverlayStore.getSnapshot()).toBe(successOverlay);
    expect(t.background.cachedUser()).toMatchObject({
      id: "user-2",
      entitlements: SECOND_ACCOUNT_PURCHASE,
    });
  });

  it("starts a native purchase before an account is known", async () => {
    const { globalLogic, services } = await setupGlobalUILogicTest();
    const cancelled: UpgradeFlowResult = { ...PURCHASED, status: "cancelled" };
    services.upgradeFlow = {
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
    expect(buyers).toEqual(["user-1", "user-2"]);

    purchases[0].resolve(PURCHASED);
    await expect(firstAction).resolves.toMatchObject({ allowed: false });
    expect(t.background.trace.filter((entry) => entry.includes(SYNC))).toEqual(
      [],
    );
    t.expectSecondAccountUntouched();

    // The phone app opens one store sheet for all requests that it gets, so
    // both callers of the account get the answer to its newest request.
    const newest = t.globalLogic.requestUpgradeFlow({ source: "settings" });
    expect(buyers).toEqual(["user-1", "user-2", "user-2"]);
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
    const syncCount = () =>
      t.background.trace.filter((entry) => entry.includes(SYNC)).length;
    const setSync = (outcome: string, entitlement: UsageEntitlement | null) => {
      t.background.server.functionResults[SYNC] = { outcome, entitlement };
    };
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
      syncCount,
      setSync,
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
    const releaseSync = t.background.hold(`function.${SYNC}`);
    const purchase = t.globalLogic.requestUpgradeFlow({
      source: "action-gate",
    });
    await t.waitForRequests(1);
    t.answer(0, "purchased");
    await waitForCall(t.background.trace, `function.${SYNC}`);

    const joined = t.globalLogic.requestUpgradeFlow({ source: "settings" });
    releaseSync();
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

    t.setFirstAccountCredits(FIRST_ACCOUNT_CREDITS);
    await t.background.logic.getCurrentUser();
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
    t.expectSecondAccountUntouched();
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
    t.expectSecondAccountUntouched();
  });
});
