import { describe, expect, it, vi } from "vitest";
import {
  SearchModeToggleLogic,
  type SearchModeToggleLogicInputs,
} from "./search-mode-toggle-logic";

async function start(
  onAskSelected: SearchModeToggleLogicInputs["onAskSelected"],
) {
  const logic = new SearchModeToggleLogic({
    initialInputs: { mode: "hybrid", onModeChange: () => {}, onAskSelected },
  });
  await logic.initialize();
  return logic;
}

describe("SearchModeToggleLogic Ask option", () => {
  it("runs Ask in the click itself, before the click can close the toggle", async () => {
    const asked = vi.fn(() => true);
    const logic = await start(asked);

    logic.clickModeOption("ask");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(logic.state.askAgentLaunchStatus).toBe("opening");

    await vi.waitFor(() =>
      expect(logic.state.askAgentLaunchStatus).toBe("opened"),
    );
    await logic.cleanup();
  });

  it("ends the launch status when the Ask callback throws", async () => {
    const logic = await start(() => {
      throw new Error("Ask is not available");
    });

    logic.clickModeOption("ask");
    expect(logic.state.askAgentLaunchStatus).toBe("opening");

    await vi.waitFor(() => expect(logic.state.askAgentLaunchStatus).toBeNull());
    await logic.cleanup();
  });
});
