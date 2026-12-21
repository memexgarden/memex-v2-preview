import { describe, expect, it } from "vitest";
import { setupLogicTest } from "../tests/full-application.js";
import { KeepAliveScopeLogic } from "./keep-alive-scope-logic.js";

function setupTest() {
  return setupLogicTest(
    {},
    () => new KeepAliveScopeLogic({ initialInputs: { hidden: false } }),
  );
}

describe("KeepAliveScopeLogic tests", () => {
  it("should follow the route as it hides and shows", async () => {
    const { logic } = await setupTest();
    expect(logic.state.hidden).toEqual(false);

    logic.receiveInputs({ hidden: true });
    expect(logic.state.hidden).toEqual(true);

    logic.receiveInputs({ hidden: false });
    expect(logic.state.hidden).toEqual(false);
  });

  it("should hold a cleanup back until the outlet drops the route", async () => {
    const { logic } = await setupTest();
    const ran: string[] = [];
    logic.deferCleanup(() => ran.push("kept"));
    const cancel = logic.deferCleanup(() => ran.push("cancelled"));
    cancel();
    expect(ran).toEqual([]);
    expect(logic.isDropped).toEqual(false);

    await logic.cleanup();

    expect(logic.isDropped).toEqual(true);
    expect(ran).toEqual(["kept"]);
  });

  it("should run a cleanup at once after the drop", async () => {
    const { logic } = await setupTest();
    await logic.cleanup();
    const ran: string[] = [];

    const cancel = logic.deferCleanup(() => ran.push("late"));
    cancel();

    expect(ran).toEqual(["late"]);
  });

  it("should keep the scroll position that the route saved", async () => {
    const { logic } = await setupTest();
    expect(logic.savedScroll).toEqual(0);

    logic.saveScroll(420);

    expect(logic.savedScroll).toEqual(420);
  });
});
