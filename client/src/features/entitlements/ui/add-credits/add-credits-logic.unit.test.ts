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
  const open = vi.fn(() => ({ closed: false, close: vi.fn(), location: {} }));
  const globalLogic = {
    state: { user: { id: "buyer", entitlements: balance(0) } },
    requestUpgradeFlow: vi.fn(async () => ({ status: "purchased" })),
    syncEntitlementsState: vi.fn(async () => undefined),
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
      open,
      ...(options.isMobileApp ? { __memexHostEnvironment: MOBILE_APP } : {}),
    },
    initialInputs: {},
  } as never);
  return { logic, entitlements, globalLogic, warn, captureError, open };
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

describe("AddCreditsLogic after another account signs in", () => {
  function signInOtherAccount(
    globalLogic: ReturnType<typeof createLogic>["globalLogic"],
  ) {
    globalLogic.state.user = { id: "next-user", entitlements: balance(0) };
  }

  it("does not give the next account the credits of a saved card payment", async () => {
    const { logic, entitlements, globalLogic, captureError } = createLogic();
    entitlements.getSavedCard.mockResolvedValueOnce({
      card: { brand: "visa", last4: "4242" },
    } as never);
    const payment = Promise.withResolvers<never>();
    entitlements.checkout.mockReturnValueOnce(payment.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.waitFor(() => expect(logic.state.step).toBe("confirm"));
    const purchase = logic.confirmPurchase();

    signInOtherAccount(globalLogic);
    payment.resolve({
      status: "succeeded",
      entitlement: balance(5_000_000),
    } as never);
    await purchase;

    expect(globalLogic.syncEntitlementsState).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state.step).toBe("packs");
    await logic.cleanup();
  });

  it("does not offer the next account the saved card of the previous account", async () => {
    const { logic, entitlements, globalLogic } = createLogic();
    const read = Promise.withResolvers<never>();
    entitlements.getSavedCard.mockReturnValueOnce(read.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);

    signInOtherAccount(globalLogic);
    read.resolve({ card: { brand: "visa", last4: "4242" } } as never);
    await vi.waitFor(() => expect(logic.state.purchaseState).toBe("success"));

    expect(logic.state).toMatchObject({ step: "packs", savedCard: null });
    await logic.cleanup();
  });

  it("closes the payment tab that loads for the previous account", async () => {
    const { logic, entitlements, globalLogic, open } = createLogic();
    const link = Promise.withResolvers<never>();
    entitlements.checkout.mockReturnValueOnce(link.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));

    signInOtherAccount(globalLogic);
    link.resolve({
      status: "payment_link",
      checkoutUrl: "https://checkout.example/session",
    } as never);
    await vi.waitFor(() => expect(logic.state.step).toBe("packs"));

    const tab = open.mock.results[0].value;
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location).toEqual({});
    await logic.cleanup();
  });

  it.each([
    ["a Stripe payment", false],
    ["a mobile purchase", true],
  ])("stops the credit reads of %s", async (_name, isMobileApp) => {
    vi.useFakeTimers();
    const { logic, entitlements, globalLogic, captureError } = createLogic({
      isMobileApp,
    });
    const read = Promise.withResolvers<UsageEntitlement>();
    entitlements.getFreshEntitlements.mockReturnValueOnce(read.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);

    signInOtherAccount(globalLogic);
    read.resolve(balance(5_000_000));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(globalLogic.syncEntitlementsState).not.toHaveBeenCalled();
    expect(entitlements.getFreshEntitlements).toHaveBeenCalledTimes(1);
    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state.step).toBe("packs");
    await logic.cleanup();
  });
});

describe("AddCreditsLogic when the paid balance cannot be stored", () => {
  it.each([
    ["a Stripe payment", false],
    ["a mobile purchase", true],
  ])(
    "reports the failure of %s once and shows the packs",
    async (_name, isMobileApp) => {
      vi.useFakeTimers();
      const { logic, entitlements, globalLogic, captureError } = createLogic({
        isMobileApp,
      });
      entitlements.getFreshEntitlements.mockResolvedValueOnce(
        balance(5_000_000),
      );
      globalLogic.syncEntitlementsState.mockRejectedValueOnce(
        new Error("storage failed"),
      );
      await logic.initialize();
      logic.selectPack(logic.state.packs[0].planId);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(captureError).toHaveBeenCalledTimes(1);
      expect(logic.state).toMatchObject({
        step: "packs",
        purchaseState: "error",
      });
      await logic.cleanup();
    },
  );
});

describe("AddCreditsLogic when the payment page cannot open", () => {
  it("closes the tab, reports the failure once and shows the packs", async () => {
    const { logic, entitlements, captureError, open } = createLogic();
    entitlements.checkout.mockRejectedValueOnce(new Error("offline"));
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.waitFor(() => expect(logic.state.purchaseState).toBe("error"));

    expect(open.mock.results[0].value.close).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      step: "packs",
      purchaseError: "Could not open the payment page. Please try again.",
    });
    await logic.cleanup();
  });

  it("closes the tab when the view closes before the page is ready", async () => {
    const { logic, entitlements, open } = createLogic();
    const link = Promise.withResolvers<never>();
    entitlements.checkout.mockReturnValueOnce(link.promise);
    await logic.initialize();
    logic.selectPack(logic.state.packs[0].planId);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));

    const closed = logic.cleanup();
    link.resolve({
      status: "payment_link",
      checkoutUrl: "https://checkout.example/session",
    } as never);
    await closed;

    const tab = open.mock.results[0].value;
    await vi.waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1));
    expect(tab.location).toEqual({});
  });
});
