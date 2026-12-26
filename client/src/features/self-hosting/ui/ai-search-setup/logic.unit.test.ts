// @vitest-environment happy-dom
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { AiSearchSetupProps } from "../../types";
import { AiSearchSetupLogic } from "./logic";

type Inputs = Pick<AiSearchSetupProps, "warning" | "openRequest" | "onReady">;

async function start(inputs: Omit<Inputs, "onReady">) {
  const onReady = vi.fn();
  const logic = new AiSearchSetupLogic({
    auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
    adminUpdate: { getFeatures: vi.fn(() => Effect.never) },
    errorHandling: { events: { emitDetached: vi.fn() } },
    features: {
      state: { pricesByOrigin: {}, pricesLoadErrorByOrigin: {} },
      subscribe: () => () => {},
      holdPrices: () => () => {},
      ensurePrices: async () => {},
    },
    initialInputs: { ...inputs, onReady },
  } as unknown as ConstructorParameters<typeof AiSearchSetupLogic>[0]);
  await logic.initialize();
  return {
    logic,
    receive: (next: Omit<Inputs, "onReady">) =>
      logic.receiveInputs({ ...next, onReady }),
  };
}

it("opens for a warning that is there when it mounts, once per kind", async () => {
  const { logic, receive } = await start({ warning: "openrouter_key_missing" });
  expect(logic.state.open).toBe(true);

  logic.close();
  receive({ warning: undefined });
  receive({ warning: "openrouter_key_missing" });
  expect(logic.state.open).toBe(false);

  receive({ warning: "memex_credits_exhausted" });
  expect(logic.state.open).toBe(true);
  await logic.cleanup();
});

it("opens for each press of the set-up button, also the one that mounts it", async () => {
  const { logic, receive } = await start({ openRequest: 1 });
  expect(logic.state.open).toBe(true);

  logic.close();
  receive({ warning: "search_quality_degraded", openRequest: 1 });
  expect(logic.state.open).toBe(false);

  receive({ openRequest: 2 });
  expect(logic.state.open).toBe(true);
  await logic.cleanup();
});
