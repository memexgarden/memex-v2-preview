// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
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
const secondUser = buildTestUser({
  id: "user-2",
  entitlements: SECOND_ACCOUNT_CREDITS,
});
const PURCHASED: UpgradeFlowResult = {
  requestId: "purchase-1",
  source: "action-gate",
  status: "purchased",
};

async function setup(remote: {
  entitlements?: Record<string, unknown>;
  auth?: Record<string, unknown>;
}) {
  const saved: Array<UsageEntitlement | null> = [];
  const save = async (value: UsageEntitlement | null) => {
    saved.push(value);
  };
  const { globalLogic, services } = await setupGlobalUILogicTest({
    initialUser: buildTestUser({ entitlements: EMPTY }),
    remote: {
      entitlements: remote.entitlements,
      auth: {
        setCurrentUserEntitlements: save,
        setCurrentUserEntitlementsInMemory: save,
        ...remote.auth,
      },
    },
  });
  const expectSecondAccountUntouched = () => {
    expect(globalLogic.state.user?.id).toBe("user-2");
    expect(globalLogic.state.user?.entitlements).toEqual(
      SECOND_ACCOUNT_CREDITS,
    );
    expect(saved).toEqual([]);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  };
  return { globalLogic, services, saved, expectSecondAccountUntouched };
}

describe("global UI entitlements after an account change", () => {
  it("drops a credit refresh of the previous account", async () => {
    const read = Promise.withResolvers<UsageEntitlement>();
    const { globalLogic, expectSecondAccountUntouched } = await setup({
      entitlements: { getEntitlements: () => read.promise },
    });

    const refresh = globalLogic.refreshEntitlementsFromSourceOfTruth();
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    globalLogic.acceptAuthenticatedUser(secondUser);
    read.resolve(FIRST_ACCOUNT_CREDITS);

    await rejected;
    expectSecondAccountUntouched();
  });

  it("stops polling for the credits of the previous account", async () => {
    let reads = 0;
    const { globalLogic } = await setup({
      entitlements: {
        getEntitlements: async () => {
          reads += 1;
          return EMPTY;
        },
      },
    });
    vi.useFakeTimers();

    const refresh = globalLogic.refreshEntitlementsFromSourceOfTruth({
      requireCredits: true,
      intervalMs: 100,
      timeoutMs: 1_000,
    });
    const rejected = expect(refresh).rejects.toThrow("The account changed");
    await vi.advanceTimersByTimeAsync(50);
    globalLogic.acceptAuthenticatedUser(secondUser);
    await vi.advanceTimersByTimeAsync(1_500);

    await rejected;
    expect(reads).toBe(1);
  });

  it("drops the cached credits of the previous account", async () => {
    const read = Promise.withResolvers<ReturnType<typeof buildTestUser>>();
    const { globalLogic, expectSecondAccountUntouched } = await setup({
      auth: { getCachedCurrentUser: () => read.promise },
    });
    globalLogic.setUsageEntitlement(null);

    const refresh = globalLogic.refreshEntitlementsOnce();
    globalLogic.acceptAuthenticatedUser(secondUser);
    read.resolve(buildTestUser({ entitlements: FIRST_ACCOUNT_CREDITS }));

    await refresh;
    expectSecondAccountUntouched();
  });

  it("drops the synced credits when the account changes during the purchase sync", async () => {
    const sync = Promise.withResolvers<unknown>();
    const syncStarted = Promise.withResolvers<void>();
    const { globalLogic, services, expectSecondAccountUntouched } = await setup(
      {
        entitlements: {
          syncMobilePurchase: () => {
            syncStarted.resolve();
            return sync.promise;
          },
        },
      },
    );
    services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => PURCHASED,
    };

    const upgrade = globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await syncStarted.promise;
    globalLogic.acceptAuthenticatedUser(secondUser);
    sync.resolve({ outcome: "up_to_date", entitlement: FIRST_ACCOUNT_CREDITS });

    await expect(upgrade).resolves.toEqual(PURCHASED);
    expectSecondAccountUntouched();
  });

  it("closes the syncing overlay when the account changes while it polls", async () => {
    const { globalLogic, services, expectSecondAccountUntouched } = await setup(
      {
        entitlements: {
          syncMobilePurchase: async () => ({
            outcome: "transfer_pending",
            entitlement: null,
          }),
          getEntitlements: async () => EMPTY,
        },
      },
    );
    services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: async () => PURCHASED,
    };
    vi.useFakeTimers();

    const upgrade = globalLogic.requestUpgradeFlow({ source: "action-gate" });
    await vi.advanceTimersByTimeAsync(100);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "upgrade-status",
      props: { mode: "syncing" },
    });
    globalLogic.acceptAuthenticatedUser(secondUser);
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(upgrade).resolves.toEqual(PURCHASED);
    expectSecondAccountUntouched();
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
    const purchases = [
      Promise.withResolvers<UpgradeFlowResult>(),
      Promise.withResolvers<UpgradeFlowResult>(),
    ];
    const buyers: Array<string | undefined> = [];
    let syncs = 0;
    const { globalLogic, services, expectSecondAccountUntouched } = await setup(
      {
        entitlements: {
          syncMobilePurchase: async () => {
            syncs += 1;
            return { outcome: "no_purchase", entitlement: null };
          },
        },
      },
    );
    services.upgradeFlow = {
      hasNativePurchases: () => true,
      requestUpgradeFlow: ({ userId }) => {
        buyers.push(userId);
        return purchases[buyers.length - 1].promise;
      },
    };

    const firstAction = globalLogic.ensureCreditsOrPromptUpgrade({
      source: "action-gate",
    });
    globalLogic.acceptAuthenticatedUser(secondUser);
    const secondUpgrade = globalLogic.requestUpgradeFlow({
      source: "settings",
    });
    expect(buyers).toEqual(["user-1", "user-2"]);

    purchases[0].resolve(PURCHASED);
    await expect(firstAction).resolves.toMatchObject({ allowed: false });
    expect(syncs).toBe(0);
    expectSecondAccountUntouched();

    // The end of the earlier purchase leaves the current one shared.
    const joined = globalLogic.requestUpgradeFlow({ source: "settings" });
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
