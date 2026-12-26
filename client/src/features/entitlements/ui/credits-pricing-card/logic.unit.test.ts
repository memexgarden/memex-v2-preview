// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreditsPricingLogic } from "./logic";

const TRIAL = {
  isTrial: true,
  amount: 0,
  usageBalanceMicros: 1_000_000,
  variantId: null,
};
const PACK = {
  isTrial: false,
  amount: 10,
  usageBalanceMicros: 10_000_000,
  variantId: "variant-10",
};

async function createLogic(startFree = vi.fn(async () => undefined)) {
  const logic = new CreditsPricingLogic({
    initialInputs: { stops: [TRIAL, PACK], startFree },
  });
  await logic.initialize();
  const assign = vi
    .spyOn(window.location, "assign")
    .mockReturnValue(undefined as never);
  return { logic, startFree, assign };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CreditsPricingLogic", () => {
  it("opens the checkout of the selected pack", async () => {
    const { logic, startFree, assign } = await createLogic();

    await logic.buy();

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      "/checkout?checkoutVariantId=variant-10",
    );
    expect(startFree).not.toHaveBeenCalled();
    expect(logic.state.buyState).toBe("success");
  });

  it("starts the free trial without a checkout", async () => {
    const { logic, startFree, assign } = await createLogic();
    logic.selectPack(0);

    await logic.buy();

    expect(startFree).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows why the free trial did not start", async () => {
    const { logic } = await createLogic(
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    logic.selectPack(0);

    await logic.buy();

    expect(logic.state).toMatchObject({
      buyState: "error",
      buyError: "offline",
    });
  });
});
