// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
});

function buildEntitlement(
  overrides: Partial<UsageEntitlement> = {},
): UsageEntitlement {
  return {
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    ...overrides,
  };
}

describe("global UI entitlements", () => {
  it("stores the usage entitlement on the signed-in user only", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const entitlement = buildEntitlement({ usageBalancePaygMicros: 5_000_000 });

    globalLogic.setUsageEntitlement(entitlement);
    expect(globalLogic.state.user).toBeFalsy();

    globalLogic.acceptAuthenticatedUser(buildTestUser());
    globalLogic.setUsageEntitlement(entitlement);
    expect(globalLogic.state.user?.entitlements).toEqual(entitlement);

    globalLogic.setUsageEntitlement(null);
    expect(globalLogic.state.user?.entitlements).toBeUndefined();
  });

  it("allows an action only when the user has enough credits", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
    });

    expect(globalLogic.isActionAllowed()).toBe(false);

    globalLogic.setUsageEntitlement(buildEntitlement());
    expect(globalLogic.isActionAllowed()).toBe(false);
    expect(globalLogic.isActionAllowed({ requiresCredits: false })).toBe(true);

    globalLogic.setUsageEntitlement(
      buildEntitlement({ usageBalanceSubscriptionMicros: 5_000_000 }),
    );
    expect(globalLogic.isActionAllowed()).toBe(true);
  });

  it("shows the out-of-credits overlay when a refused action asks for the pricing modal", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
    });
    globalLogic.setUsageEntitlement(buildEntitlement());

    expect(globalLogic.isActionAllowed({ showPricingModal: true })).toBe(false);

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "out-of-credits",
    });
  });

  it("answers a credit check without the pricing flow when credits remain", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
    });
    globalLogic.setUsageEntitlement(
      buildEntitlement({ usageBalancePaygMicros: 1_000_000 }),
    );

    await expect(
      globalLogic.ensureCreditsOrPromptUpgrade({ source: "test" }),
    ).resolves.toEqual({ allowed: true, reason: "has-credits" });
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("opens the pricing overlay when the user has no credits and no native purchases", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
    });
    globalLogic.setUsageEntitlement(buildEntitlement());

    const result = await globalLogic.ensureCreditsOrPromptUpgrade({
      source: "test",
    });

    expect(result).toMatchObject({
      allowed: false,
      reason: "opened-pricing",
    });
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "add-credits",
    });
  });

  it("loads the cached user entitlements once and shares them with the background", async () => {
    const entitlement = buildEntitlement({ usageBalancePaygMicros: 2_000_000 });
    const sentToBackground: Array<UsageEntitlement | null> = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        auth: {
          getCachedCurrentUser: async () =>
            buildTestUser({ entitlements: entitlement }),
          setCurrentUserEntitlementsInMemory: async (
            _userId: string,
            value: UsageEntitlement | null,
          ) => {
            sentToBackground.push(value);
          },
        },
      },
    });

    await expect(globalLogic.refreshEntitlementsOnce()).resolves.toEqual(
      entitlement,
    );

    expect(globalLogic.state.user?.entitlements).toEqual(entitlement);
    expect(sentToBackground).toEqual([entitlement]);
  });

  it("refreshes from the source of truth until the entitlements change", async () => {
    const before = buildEntitlement({ updatedAt: 1 });
    const after = buildEntitlement({
      updatedAt: 2,
      usageBalancePaygMicros: 3_000_000,
    });
    const responses = [before, after];
    const saved: Array<UsageEntitlement | null> = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        entitlements: {
          getEntitlements: async () => responses.shift() ?? after,
        },
        auth: {
          setCurrentUserEntitlements: async (
            _userId: string,
            value: UsageEntitlement | null,
          ) => {
            saved.push(value);
          },
        },
      },
    });
    globalLogic.setUsageEntitlement(before);
    vi.useFakeTimers();

    const refresh = globalLogic.refreshEntitlementsFromSourceOfTruth({
      requireChange: true,
      intervalMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);

    await expect(refresh).resolves.toEqual(after);
    expect(globalLogic.state.user?.entitlements).toEqual(after);
    expect(saved).toEqual([after]);
  });

  it("fails when the entitlements do not change before the timeout", async () => {
    const entitlement = buildEntitlement();
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        entitlements: { getEntitlements: async () => entitlement },
      },
    });
    globalLogic.setUsageEntitlement(entitlement);
    vi.useFakeTimers();

    const refresh = globalLogic.refreshEntitlementsFromSourceOfTruth({
      requireChange: true,
      timeoutMs: 1000,
      intervalMs: 200,
    });
    const assertion = expect(refresh).rejects.toThrow(
      "Timed out waiting for entitlements to refresh",
    );
    await vi.advanceTimersByTimeAsync(1500);

    await assertion;
  });
});
