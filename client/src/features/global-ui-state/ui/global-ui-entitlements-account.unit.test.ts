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
import type { UpgradeFlowResult } from "@/features/entitlements/types";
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
  const { globalLogic, services } = await setupGlobalUILogicTest({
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

    // The end of the earlier purchase leaves the current one shared.
    const joined = t.globalLogic.requestUpgradeFlow({ source: "settings" });
    expect(buyers).toHaveLength(2);
    const cancelled: UpgradeFlowResult = {
      requestId: "purchase-2",
      source: "settings",
      status: "cancelled",
    };
    purchases[1].resolve(cancelled);
    await expect(Promise.all([secondUpgrade, joined])).resolves.toEqual([
      cancelled,
      cancelled,
    ]);
  });
});
