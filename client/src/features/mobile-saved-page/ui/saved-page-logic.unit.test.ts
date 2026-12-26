import { describe, expect, it, onTestFinished, vi } from "vitest";
import { SavedPageLogic } from "./saved-page-logic";

async function createSavedPage() {
  const bridge = {
    reportError: vi.fn(async () => {}),
    subscribeToBack: () => () => {},
    onBack: vi.fn(async () => {}),
    onAnnotate: vi.fn(async () => {}),
  };
  const logic = new SavedPageLogic({
    bridge: bridge as never,
    initialInputs: { processingRequestId: null },
  });
  onTestFinished(() => logic.cleanup());
  onTestFinished(logic.plugins.confirmation.mountDialog());
  await logic.initialize();
  return { logic, bridge };
}

describe.each([
  ["back", "onBack"],
  ["annotate", "onAnnotate"],
] as const)("SavedPageLogic %s", (action, open) => {
  it("leaves at once without note changes", async () => {
    const { logic, bridge } = await createSavedPage();

    await logic[action]();

    expect(bridge[open]).toHaveBeenCalledOnce();
    expect(logic.state[`${action}State`]).toBe("success");
  });

  it("asks before it discards a note, also for a second press", async () => {
    const { logic, bridge } = await createSavedPage();
    logic.setNote("Draft");

    const first = logic[action]();
    const second = logic[action]();
    await first;
    expect(bridge[open]).not.toHaveBeenCalled();
    logic.plugins.confirmation.confirm();
    await second;

    expect(bridge[open]).toHaveBeenCalledOnce();
  });

  it("shows the failure of the app and rejects", async () => {
    const { logic, bridge } = await createSavedPage();
    bridge[open].mockRejectedValue(new Error("App is not ready"));

    await expect(logic[action]()).rejects.toThrow("App is not ready");

    expect(logic.state[`${action}Error`]).toBe("App is not ready");
    expect(bridge.reportError).toHaveBeenCalledWith(
      "App is not ready",
      `mobile-saved-page:${action}`,
    );
  });

  it("ignores a late navigation failure after restart", async () => {
    const { logic, bridge } = await createSavedPage();
    const reply = Promise.withResolvers<void>();
    bridge[open].mockReturnValueOnce(reply.promise);

    const leaving = logic[action]();
    expect(bridge[open]).toHaveBeenCalledOnce();
    await logic.cleanup();
    await logic.initialize();
    await logic[action]();
    await expect(leaving).resolves.toBeUndefined();

    reply.reject(new Error("Previous page closed"));
    await expect(reply.promise).rejects.toThrow("Previous page closed");
    expect(logic.state[`${action}State`]).toBe("success");
    expect(logic.state[`${action}Error`]).toBeNull();
    expect(bridge.reportError).not.toHaveBeenCalled();
  });

  it("does not leave a page that shows again after the answer", async () => {
    const { logic, bridge } = await createSavedPage();
    logic.setNote("Draft");

    const left = logic[action]();
    logic.plugins.confirmation.confirm();
    void logic.cleanup();
    await Promise.all([left, logic.initialize()]);

    expect(bridge[open]).not.toHaveBeenCalled();
    expect(logic.state.note).toBe("Draft");
  });
});
