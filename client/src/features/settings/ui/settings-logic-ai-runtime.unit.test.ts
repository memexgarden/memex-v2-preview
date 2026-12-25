import { describe, expect, it, vi } from "vitest";
import {
  connection,
  createSettingsLogic,
  defaultSettings,
  settled,
} from "./test-settings-logic";

function model(id: string, name: string) {
  return { id, name, provider: "codex", isDefault: false };
}

function lastRouteSave(
  bgModules: ReturnType<typeof createSettingsLogic>["bgModules"],
) {
  const calls = bgModules.settings.updateSettingsForSettingsRoute.mock.calls;
  return calls[calls.length - 1][0];
}

describe("SettingsLogic AI runtime", () => {
  it("loads the task preferences and the missing model lists on start", async () => {
    const { logic, bgModules } = createSettingsLogic();
    bgModules.aiExecutions.listConnections.mockResolvedValue([
      connection("c1"),
      connection("c2", { status: "reauthentication_required" }),
      connection("or", { provider: "openrouter" }),
    ]);
    bgModules.aiExecutions.listConnectionModels.mockResolvedValue([
      model("m-b", "Beta"),
      model("m-a", "Alpha"),
    ]);
    await logic.initialize();
    expect(logic.state.aiRuntimePreferences).toEqual({
      chat: {
        taskKind: "chat",
        connectionId: null,
        modelId: null,
        betaEnabled: true,
      },
      auto_tagging: {
        taskKind: "auto_tagging",
        connectionId: null,
        modelId: null,
        betaEnabled: true,
      },
      content_summary: {
        taskKind: "content_summary",
        connectionId: null,
        modelId: null,
        betaEnabled: true,
      },
    });
    expect(bgModules.aiExecutions.listConnectionModels.mock.calls).toEqual([
      ["c1"],
    ]);
    expect(
      bgModules.aiExecutions.refreshConnectionModels,
    ).not.toHaveBeenCalled();
    expect(
      lastRouteSave(bgModules).aiChat.config.providerRuntime.connections.c1,
    ).toMatchObject({
      provider: "codex",
      selectedModelId: null,
      availableModels: [model("m-a", "Alpha"), model("m-b", "Beta")],
    });
    expect(logic.state.aiRuntimeState).toBe("success");
  });

  it("refreshes every model list, skips a changed connection and keeps the first error", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    bgModules.aiExecutions.listConnections
      .mockResolvedValueOnce([
        connection("c1"),
        connection("c2"),
        connection("c3"),
      ])
      .mockResolvedValueOnce([
        connection("c1"),
        connection("c2", { credential: { id: "rotated" } }),
      ]);
    bgModules.aiExecutions.refreshConnectionModels.mockImplementation(
      async (id: string) => {
        if (id === "c3") throw new Error("c3 failed");
        return [model(`${id}-model`, id)];
      },
    );
    await logic.refreshAiRuntimeModels();
    const connections =
      lastRouteSave(bgModules).aiChat.config.providerRuntime.connections;
    expect(Object.keys(connections)).toEqual(["c1"]);
    expect(connections.c1.availableModels).toEqual([model("c1-model", "c1")]);
    expect(logic.state.aiRuntimeError).toBe("Some models could not be loaded.");
    expect(logic.state.aiRuntimeState).toBe("success");

    bgModules.aiExecutions.listConnections.mockResolvedValueOnce([
      connection("c3"),
    ]);
    const saves =
      bgModules.settings.updateSettingsForSettingsRoute.mock.calls.length;
    await expect(logic.refreshAiRuntimeModels()).rejects.toThrow(
      "The models could not be loaded.",
    );
    expect(
      bgModules.settings.updateSettingsForSettingsRoute,
    ).toHaveBeenCalledTimes(saves);
    expect(logic.state.aiRuntimeState).toBe("error");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        options: {
          context: "settings-ai-runtime-models-refresh-failed",
          errorClass: "yellow",
        },
      }),
    );
  });

  it("shows a failed preference load", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    bgModules.aiExecutions.getTaskPreference.mockRejectedValueOnce(
      new Error("preferences failed"),
    );
    await expect(logic.refreshAiRuntimeSettings()).rejects.toMatchObject({
      message: "Your model choices could not be loaded.",
      cause: { message: "preferences failed" },
    });
    expect(logic.state.aiRuntimeError).toBe(
      "Your model choices could not be loaded.",
    );
    expect(logic.state.aiRuntimeState).toBe("error");
  });

  it("loads the model choices and every model list again after a failure", async () => {
    const { logic, bgModules } = createSettingsLogic();
    bgModules.aiExecutions.getTaskPreference.mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    await logic.initialize();
    expect(logic.state.aiRuntimeError).toBe(
      "Your model choices could not be loaded.",
    );
    bgModules.aiExecutions.getTaskPreference.mockImplementation(
      async (taskKind: string) => ({ taskKind }),
    );
    bgModules.aiExecutions.listConnections.mockResolvedValue([
      connection("c1"),
    ]);

    logic.retryAiRuntimeLoad();

    await vi.waitFor(() =>
      expect(
        bgModules.aiExecutions.refreshConnectionModels,
      ).toHaveBeenCalledWith("c1"),
    );
    await vi.waitFor(() => expect(logic.state.aiRuntimeState).toBe("success"));
    expect(logic.state.aiRuntimeError).toBeNull();
    expect(logic.state.aiRuntimePreferences.chat).toEqual({ taskKind: "chat" });
  });

  it("stops the model refresh when the page closes", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const list = Promise.withResolvers<unknown[]>();
    bgModules.aiExecutions.listConnections.mockReturnValueOnce(list.promise);
    const refresh = logic.refreshAiRuntimeModels();
    await settled();
    await logic.cleanup();
    list.resolve([connection("c1")]);
    await refresh;
    expect(
      bgModules.aiExecutions.refreshConnectionModels,
    ).not.toHaveBeenCalled();
  });

  it("opens, closes and finishes the provider connection dialog", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    logic.openAiProviderConnection("claude", "connection-failed");
    expect(logic.state.aiProviderConnectionDialog).toEqual({
      defaultProvider: "claude",
      mode: "connection-failed",
    });
    logic.openAiProviderConnection();
    expect(logic.state.aiProviderConnectionDialog).toEqual({
      defaultProvider: undefined,
      mode: "connection-required",
    });
    const reads =
      bgModules.settings.getSettingsForSettingsRoute.mock.calls.length;
    await logic.onAiProviderConnected();
    expect(bgModules.settings.refreshSettings).toHaveBeenCalledWith({
      afterPending: true,
    });
    expect(
      bgModules.settings.getSettingsForSettingsRoute,
    ).toHaveBeenCalledTimes(reads + 1);
    expect(logic.state.aiProviderConnectionDialog).toBeNull();
    expect(logic.state.aiProviderConnectedState).toBe("success");
  });

  it("removes a connection and updates a task preference", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.removeAiRuntimeConnection("c1");
    expect(bgModules.aiExecutions.deleteConnection).toHaveBeenCalledWith("c1");
    expect(logic.state.removeAiRuntimeConnectionState).toBe("success");

    logic.selectAiRuntimeTaskModel("chat", null);
    logic.selectAiRuntimeTaskModel("chat", "not a selection");
    expect(bgModules.aiExecutions.updateTaskPreference).not.toHaveBeenCalled();
    await logic.updateAiRuntimeTaskPreference({
      taskKind: "chat",
      connectionId: "c1",
      modelId: "m1",
    });
    expect(bgModules.aiExecutions.updateTaskPreference).toHaveBeenCalledWith(
      "chat",
      { connectionId: "c1", modelId: "m1", betaEnabled: true },
    );
    expect(logic.state.aiRuntimePreferences.chat).toEqual({
      taskKind: "chat",
      connectionId: "c1",
      modelId: "m1",
      betaEnabled: true,
    });
  });

  it("validates a connection once at a time and opens the dialog for a lapsed subscription", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    const settings = defaultSettings();
    settings.aiChat.config.aiProviderConnections = [
      {
        id: "lapsed",
        provider: "claude",
        authMode: "subscription",
        status: "reauthentication_required",
      },
    ];
    globalLogic.plugins.settings.state.settings = settings;
    await logic.initialize();
    await logic.validateAiRuntimeConnection("lapsed");
    expect(bgModules.aiExecutions.validateConnection).not.toHaveBeenCalled();
    expect(logic.state.aiProviderConnectionDialog).toEqual({
      defaultProvider: "claude",
      mode: "connection-failed",
    });
    expect(logic.state.aiRuntimeValidatingConnections).toEqual({
      lapsed: false,
    });

    const validation = Promise.withResolvers<undefined>();
    bgModules.aiExecutions.validateConnection.mockReturnValueOnce(
      validation.promise,
    );
    const first = logic.validateAiRuntimeConnection("c1");
    expect(logic.state.aiRuntimeValidatingConnections.c1).toBe(true);
    await logic.validateAiRuntimeConnection("c1");
    expect(bgModules.aiExecutions.validateConnection).toHaveBeenCalledTimes(1);
    validation.reject(new Error("invalid key"));
    await first;
    expect(logic.state.aiConnectionErrors).toEqual({
      c1: "Could not check this account. Try again.",
    });
    expect(logic.state.aiRuntimeError).toBeNull();
    expect(logic.state.aiRuntimeValidatingConnections.c1).toBe(false);
    expect(bgModules.aiExecutions.getTaskPreference).toHaveBeenCalledTimes(6);
  });

  it("saves the ask button provider and ignores unknown values", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    logic.selectAskButtonProvider("nope");
    logic.selectAskButtonProvider(null);
    await settled();
    expect(
      bgModules.settings.updateSettingsForSettingsRoute,
    ).not.toHaveBeenCalled();
    await logic.setAskButtonProvider("claude");
    expect(
      lastRouteSave(bgModules).aiChat.config.externalAgentLaunchPreference,
    ).toEqual({ provider: "claude", destination: "web" });
    await logic.setAskButtonProvider("openrouter");
    expect(
      lastRouteSave(bgModules).aiChat.config.externalAgentLaunchPreference,
    ).toEqual({ provider: "openrouter", destination: "web" });
    expect(logic.state.showSavedMessage).toBe(true);
    await logic.setAskButtonProvider("");
    expect(
      lastRouteSave(bgModules).aiChat.config.externalAgentLaunchPreference,
    ).toBeNull();
    bgModules.settings.updateSettingsForSettingsRoute.mockRejectedValueOnce(
      new Error("save failed"),
    );
    await expect(logic.setAskButtonProvider("grok")).resolves.toBeUndefined();
    expect(logic.state.settingsMutationState).toBe("error");
    expect(logic.state.aiRuntimeError).toBeNull();
  });

  it("saves the master prompt", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.setAIChatMasterPrompt("   ");
    expect(lastRouteSave(bgModules).aiChat.config.masterPrompt).toBe("");
    await logic.setAIChatMasterPrompt("Be brief");
    expect(lastRouteSave(bgModules).aiChat.config.masterPrompt).toBe(
      "Be brief",
    );
    expect(logic.state.updateMasterPromptState).toBe("success");
    bgModules.settings.updateSettingsForSettingsRoute.mockRejectedValueOnce(
      new Error("save failed"),
    );
    await expect(logic.setAIChatMasterPrompt("x")).rejects.toThrow(
      "save failed",
    );
    expect(logic.state.updateMasterPromptState).toBe("error");
  });

  it("waits for a queued AI runtime task before the next one runs", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const order: string[] = [];
    const preferences = Promise.withResolvers<null>();
    bgModules.aiExecutions.getTaskPreference.mockImplementationOnce(
      async () => {
        order.push("preferences");
        return preferences.promise;
      },
    );
    const refresh = logic.refreshAiRuntimeSettings();
    const models = logic.refreshAiRuntimeModels();
    await vi.waitFor(() => expect(order).toEqual(["preferences"]));
    const reads = bgModules.aiExecutions.listConnections.mock.calls.length;
    preferences.resolve(null);
    await refresh;
    await models;
    expect(bgModules.aiExecutions.listConnections).toHaveBeenCalledTimes(
      reads + 1,
    );
  });
});
