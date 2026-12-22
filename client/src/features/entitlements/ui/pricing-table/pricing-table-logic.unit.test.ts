// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  PricingTableLogic,
  type PricingTableLogicDependencies,
} from "./pricing-table-logic";

const CHECKOUT_URL = "https://checkout.example/session";
const OPTION = { variantId: "variant-1" };

function createLogic(inputs: Partial<PricingTableLogicDependencies> = {}) {
  const logError = vi.fn();
  const getEntitlements = vi.fn(
    async (): Promise<UsageEntitlement | null> => null,
  );
  const createCheckout = vi.fn(async (): Promise<{ checkoutUrl?: string }> => ({
    checkoutUrl: CHECKOUT_URL,
  }));
  const logic = new PricingTableLogic({
    services: { logger: { error: logError, warn: vi.fn() } as never },
    initialInputs: { getEntitlements, createCheckout, ...inputs },
  });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const assign = vi
    .spyOn(window.location, "assign")
    .mockReturnValue(undefined as never);
  return { logic, logError, getEntitlements, createCheckout, open, assign };
}

const select = (logic: PricingTableLogic) =>
  logic.handlePlanSelect("pro-monthly" as never, OPTION);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PricingTableLogic after the page closes", () => {
  it("does not log a failed load of the plan", async () => {
    const { logic, getEntitlements, logError } = createLogic();
    const read = Promise.withResolvers<UsageEntitlement | null>();
    getEntitlements.mockReturnValueOnce(read.promise);
    const initialized = logic.initialize().catch(() => undefined);
    await vi.waitFor(() => expect(getEntitlements).toHaveBeenCalled());

    const cleanup = logic.cleanup();
    read.reject(new Error("offline"));
    await Promise.all([initialized, cleanup]);

    expect(logError).not.toHaveBeenCalled();
  });

  it("does not log a failed opening of the support chat", async () => {
    const chat = Promise.withResolvers<void>();
    const { logic, logError } = createLogic({
      onHelpClick: () => chat.promise,
    });
    await logic.initialize();
    logic.handleHelpClick();

    await logic.cleanup();
    chat.reject(new Error("offline"));
    await chat.promise.catch(() => undefined);
    await Promise.resolve();

    expect(logError).not.toHaveBeenCalled();
  });

  it.each(["same-tab", "new-tab"] as const)(
    "does not open a checkout that was created late (%s)",
    async (checkoutNavigationMode) => {
      const checkout = Promise.withResolvers<{ checkoutUrl?: string }>();
      const waitForCheckoutSuccess = vi.fn(async () => undefined);
      const { logic, open, assign } = createLogic({
        checkoutNavigationMode,
        createCheckout: () => checkout.promise,
        waitForCheckoutSuccess,
      });
      await logic.initialize();
      const selected = select(logic);

      await logic.cleanup();
      checkout.resolve({ checkoutUrl: CHECKOUT_URL });
      await selected;

      expect(open).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      expect(waitForCheckoutSuccess).not.toHaveBeenCalled();
    },
  );

  it("does not log a checkout that failed late", async () => {
    const checkout = Promise.withResolvers<{ checkoutUrl?: string }>();
    const { logic, logError } = createLogic({
      createCheckout: () => checkout.promise,
    });
    await logic.initialize();
    const selected = select(logic);

    await logic.cleanup();
    checkout.reject(new Error("offline"));
    await selected;

    expect(logError).not.toHaveBeenCalled();
  });

  it("does not check the plan when the payment ends late", async () => {
    const payment = Promise.withResolvers<void>();
    const waitForCheckoutSuccess = vi.fn(() => payment.promise);
    const { logic, getEntitlements } = createLogic({ waitForCheckoutSuccess });
    await logic.initialize();
    const selected = select(logic);
    await vi.waitFor(() => expect(waitForCheckoutSuccess).toHaveBeenCalled());
    getEntitlements.mockClear();

    await logic.cleanup();
    // The page shows again before the payment of the earlier run ends.
    await logic.initialize();
    getEntitlements.mockClear();
    payment.resolve();
    await selected;

    expect(getEntitlements).not.toHaveBeenCalled();
    expect(logic.state.isCheckingEntitlements).toBe(false);
  });

  it("does not log a payment wait that failed late", async () => {
    const payment = Promise.withResolvers<void>();
    const waitForCheckoutSuccess = vi.fn(() => payment.promise);
    const { logic, logError } = createLogic({ waitForCheckoutSuccess });
    await logic.initialize();
    const selected = select(logic);
    await vi.waitFor(() => expect(waitForCheckoutSuccess).toHaveBeenCalled());

    await logic.cleanup();
    payment.reject(new Error("closed"));
    await selected;

    expect(logError).not.toHaveBeenCalled();
  });

  it("stops the plan poll and ends its status after a restart", async () => {
    vi.useFakeTimers();
    const { logic, getEntitlements } = createLogic();
    await logic.initialize();
    const poll = logic.checkEntitlementsPoll();
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.isCheckingEntitlements).toBe(true);

    await logic.cleanup();
    getEntitlements.mockClear();
    await vi.advanceTimersByTimeAsync(5_000);
    await poll;
    expect(getEntitlements).not.toHaveBeenCalled();

    await logic.initialize();
    expect(logic.state.isCheckingEntitlements).toBe(false);
    await logic.cleanup();
  });

  it("does not show the timeout of an earlier run", async () => {
    vi.useFakeTimers();
    const { logic } = createLogic();
    await logic.initialize();
    const poll = logic.checkEntitlementsPoll();
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    await logic.initialize();
    // The clock passes the poll limit during the last wait of the poll.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await poll;

    expect(logic.state.checkoutError).toBeNull();
    await logic.cleanup();
  });

  it("does not log a failed read of the plan poll", async () => {
    const { logic, getEntitlements, logError } = createLogic();
    await logic.initialize();
    const read = Promise.withResolvers<UsageEntitlement | null>();
    getEntitlements.mockReturnValueOnce(read.promise);
    const poll = logic.checkEntitlementsPoll();

    await logic.cleanup();
    read.reject(new Error("offline"));
    await poll;

    expect(logError).not.toHaveBeenCalled();
  });
});

describe("PricingTableLogic while the page is open", () => {
  it("opens the checkout and logs a failed one", async () => {
    const { logic, createCheckout, assign, logError } = createLogic({
      checkoutNavigationMode: "same-tab",
    });
    await logic.initialize();
    createCheckout.mockRejectedValueOnce(new Error("offline"));
    await select(logic);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      checkoutState: "error",
      checkoutError: "offline",
    });

    await select(logic);
    expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    await logic.cleanup();
  });
});
