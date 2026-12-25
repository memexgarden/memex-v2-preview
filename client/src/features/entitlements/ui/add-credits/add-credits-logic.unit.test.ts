import { Effect } from "effect";
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import { AddCreditsLogic } from "./add-credits-logic";

const POLL_MS = 2_000;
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

function balance(usageBalancePaygMicros: number): UsageEntitlement {
  return {
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros,
  };
}

function createLogic(options: { isMobileApp?: boolean } = {}) {
  const entitlements = {
    getSavedCard: vi.fn(async () => ({ card: null })),
    checkout: vi.fn(async () => ({
      status: "payment_link",
      checkoutUrl: "https://checkout.example/session",
    })),
    getFreshEntitlements: vi.fn(async () => balance(0)),
  };
  const captureError = vi.fn();
  const warn = vi.fn();
  const globalLogic = {
    state: { user: { entitlements: balance(0) } },
    requestUpgradeFlow: vi.fn(async (_params?: { signal?: AbortSignal }) => ({
      status: "purchased",
    })),
    syncEntitlementsState: vi.fn(() => Effect.void),
  };
  const logic = new AddCreditsLogic({
    services: { logger: { warn } },
    bgModules: {
      entitlements,
      errorHandling: { events: { emitDetached: captureError } },
    },
    globalLogic,
    window: {
      setTimeout: (handler: () => void, delay: number) =>
        setTimeout(handler, delay),
      open: vi.fn(() => ({ closed: false, close: vi.fn(), location: {} })),
      ...(options.isMobileApp ? { __memexHostEnvironment: MOBILE_APP } : {}),
    },
    initialInputs: {},
  } as never);
  return { logic, entitlements, globalLogic, warn, captureError };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("AddCreditsLogic after the view closes", () => {
  it("does not log a failed credit read of the checkout wait", async () => {
    vi.useFakeTimers();
    const { logic, entitlements, warn } = createLogic();
    const read = Promise.withResolvers<UsageEntitlement>();
    entitlements.getFreshEntitlements.mockReturnValueOnce(read.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);

    await logic.cleanup();
    read.reject(new Error("offline"));
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(warn).not.toHaveBeenCalled();
    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);
  });

  it("logs a failed credit read of the checkout wait while it is open", async () => {
    vi.useFakeTimers();
    const { logic, entitlements, warn } = createLogic();
    entitlements.getFreshEntitlements.mockRejectedValueOnce(
      new Error("offline"),
    );
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(warn).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("ends the wait for the store of the phone app", async () => {
    const { logic, globalLogic, entitlements, captureError } = createLogic({
      isMobileApp: true,
    });
    const answer = Promise.withResolvers<{ status: string }>();
    let viewSignal: AbortSignal | undefined;
    globalLogic.requestUpgradeFlow.mockImplementationOnce(
      (params?: { signal?: AbortSignal }) => {
        viewSignal = params?.signal;
        return answer.promise;
      },
    );
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    expect(viewSignal?.aborted).toBe(false);

    await logic.cleanup();

    expect(viewSignal?.aborted).toBe(true);
    answer.resolve({ status: "purchased" });
    await answer.promise;
    expect(entitlements.getFreshEntitlements).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("stops the credit reads of a mobile purchase", async () => {
    vi.useFakeTimers();
    const { logic, entitlements, captureError } = createLogic({
      isMobileApp: true,
    });
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(0);
    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);

    await logic.cleanup();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("does not report a timeout when the last wait of a mobile purchase ends", async () => {
    vi.useFakeTimers();
    const { logic, entitlements, captureError } = createLogic({
      isMobileApp: true,
    });
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    // The clock passes the wait limit during the closed view's last wait.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("stores the balance of a mobile purchase that arrives during the read", async () => {
    vi.useFakeTimers();
    const { logic, entitlements, globalLogic } = createLogic({
      isMobileApp: true,
    });
    const read = Promise.withResolvers<UsageEntitlement>();
    entitlements.getFreshEntitlements.mockReturnValueOnce(read.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(0);

    await logic.cleanup();
    read.resolve(balance(5_000_000));
    await vi.advanceTimersByTimeAsync(0);

    expect(globalLogic.syncEntitlementsState).toHaveBeenCalledWith(
      balance(5_000_000),
    );
  });
});
