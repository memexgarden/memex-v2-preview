import { describe, expect, it } from "vitest";
import { setupSettingsBackgroundLogic } from "./test-settings-background-logic";

describe("shared settings reads", () => {
  it("never follows a pending refresh into a new account", async () => {
    const { logic, callFunction, remote, session, emitted } =
      setupSettingsBackgroundLogic();
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    callFunction.mockImplementationOnce(async () => {
      started.resolve();
      await gate.promise;
      return { settings: remote.settings, credential: { state: "saved" } };
    });
    const first = logic.refreshSettings();
    await started.promise;
    const next = logic.refreshSettings({ afterPending: true });
    await Promise.resolve();
    session.userId = crypto.randomUUID();
    gate.resolve();
    const results = await Promise.allSettled([first, next]);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(emitted).toHaveLength(0);
  });

  it("discards an old refresh when the account changes and returns", async () => {
    const { logic, callFunction, remote, session, emitted } =
      setupSettingsBackgroundLogic();
    const userId = session.userId;
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    callFunction.mockImplementationOnce(async () => {
      started.resolve();
      await gate.promise;
      return { settings: remote.settings, credential: { state: "saved" } };
    });
    const first = Promise.allSettled([logic.refreshSettings()]);
    await started.promise;
    session.userId = crypto.randomUUID();
    await logic.refreshSettings();
    session.userId = userId;
    await logic.refreshSettings();
    const before = emitted.length;
    gate.resolve();
    expect((await first)[0].status).toBe("rejected");
    expect(emitted).toHaveLength(before);
  });

  it("discards a catalog read from a previous run and permits another load", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic();
    await logic.initialize();
    const gate = Promise.withResolvers<never[]>();
    listModels.mockReturnValueOnce(gate.promise);
    const read = logic.fetchOpenRouterModels();
    const result = Promise.allSettled([read]);
    await logic.cleanup();
    await logic.initialize();
    gate.resolve([]);
    expect((await result)[0].status).toBe("rejected");
    await logic.fetchOpenRouterModels();
    expect(listModels).toHaveBeenCalledTimes(2);
    await logic.cleanup();
  });
});
