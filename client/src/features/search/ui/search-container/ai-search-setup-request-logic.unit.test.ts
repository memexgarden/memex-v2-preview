import { expect, it } from "vitest";
import { AiSearchSetupRequestLogic } from "./ai-search-setup-request-logic";

it("needs the setup from the first warning on, also after the warning is gone", async () => {
  const logic = new AiSearchSetupRequestLogic({ initialInputs: {} });
  await logic.initialize();
  expect(logic.state).toEqual({ isNeeded: false, openRequest: 0 });

  logic.receiveInputs({ warning: "openrouter_key_missing" });
  logic.receiveInputs({ warning: undefined });
  expect(logic.state).toEqual({ isNeeded: true, openRequest: 0 });
  await logic.cleanup();
});

it("counts the presses of the set-up button", async () => {
  const logic = new AiSearchSetupRequestLogic({ initialInputs: {} });
  await logic.initialize();
  logic.open();
  logic.open();
  expect(logic.state).toEqual({ isNeeded: true, openRequest: 2 });
  await logic.cleanup();
});
