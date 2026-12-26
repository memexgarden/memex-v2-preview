// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import type { AIChatState } from "./ai-chat-logic-types";
import {
  PROVIDER_CONNECTION,
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const FASTER_MODEL: AiRuntimeModel = {
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  provider: "codex",
  isDefault: false,
  supportsThinking: false,
};

const CATALOG_MODEL: OpenRouterModelSummary = {
  id: "anthropic/claude-sonnet-4.5",
  name: "Anthropic: Claude Sonnet 4.5",
  inputPricePerMillion: 3,
  outputPricePerMillion: 15,
  supportsTools: true,
};

const SECOND_CONNECTION: AiRuntimeConnection = {
  ...PROVIDER_CONNECTION,
  id: "b7d2e0c4-5f1a-4e8b-9c3d-2a6f0e9b1c47",
  account: { email: "second@example.com", displayName: "Second account" },
};

const THIRD_CONNECTION: AiRuntimeConnection = {
  ...PROVIDER_CONNECTION,
  id: "c1a9f3e5-7b2d-4c6e-8f0a-3d5b7e9c2f18",
  account: { email: "third@example.com", displayName: "Third account" },
};

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  return test;
}

function providerModelState(state: Readonly<AIChatState>) {
  return {
    connectionState: state.providerRuntimeConnectionState,
    loadState: state.providerRuntimeModelsLoadState,
    loadError: state.providerRuntimeModelsLoadError,
    connectionId: state.providerRuntimeConnectionId,
    modelId: state.providerRuntimeModelId,
    modelIds: state.providerRuntimeModels.map((model) => model.id),
  };
}

describe("AIChatLogic provider models", () => {
  it("loads the provider account and its models on start", async () => {
    const { logic } = await setup();

    expect(providerModelState(logic.state)).toMatchInlineSnapshot(`
      {
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "connectionState": "configured",
        "loadError": null,
        "loadState": "success",
        "modelId": "gpt-6.1-terra",
        "modelIds": [
          "gpt-6.1-terra",
        ],
      }
    `);
  });

  it("rediscovers the models of a provider when the picker refreshes it", async () => {
    const refreshed: string[] = [];
    const { logic, globalLogic } = await setup({
      refreshConnectionModels: async (connectionId) => {
        refreshed.push(connectionId);
        return [FASTER_MODEL, PROVIDER_MODEL];
      },
    });

    await logic.modelSelection.refreshSelectedModelMetadata("codex");

    expect(refreshed).toEqual([PROVIDER_CONNECTION_ID]);
    expect(providerModelState(logic.state)).toMatchInlineSnapshot(`
      {
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "connectionState": "configured",
        "loadError": null,
        "loadState": "success",
        "modelId": "gpt-6.1-terra",
        "modelIds": [
          "gpt-6.1-terra",
          "gpt-6.1-terra-mini",
        ],
      }
    `);
    expect(
      globalLogic.plugins.settings.state.settings?.aiChat?.config.providerRuntime.connections[
        PROVIDER_CONNECTION_ID
      ]?.availableModels.map((model) => model.id),
    ).toMatchInlineSnapshot(`
      [
        "gpt-6.1-terra",
        "gpt-6.1-terra-mini",
      ]
    `);
  });

  it("shows and reports a failed model refresh", async () => {
    const { logic, capturedErrors } = await setup({
      refreshConnectionModels: async () => {
        throw new Error("Provider is down");
      },
    });
    const errorCount = capturedErrors.length;

    await logic.modelSelection.refreshSelectedModelMetadata("codex");

    expect(providerModelState(logic.state)).toMatchInlineSnapshot(`
      {
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "connectionState": "configured",
        "loadError": "ChatGPT: Provider is down",
        "loadState": "error",
        "modelId": undefined,
        "modelIds": [],
      }
    `);
    expect(
      capturedErrors
        .slice(errorCount)
        .map((event) =>
          event.type === "captureError" ? event.options?.context : event.type,
        ),
    ).toMatchInlineSnapshot(`
      [
        "agent-chat-refresh-provider-models",
      ]
    `);
  });

  it("loads the provider accounts again when the connection changes", async () => {
    let accounts = [PROVIDER_CONNECTION];
    const listed: string[] = [];
    const { logic, settingsSaves } = await setup({
      listConnections: async () => accounts,
      listConnectionModels: async (connectionId) => {
        listed.push(connectionId);
        return [PROVIDER_MODEL];
      },
    });
    listed.length = 0;
    accounts = [PROVIDER_CONNECTION, SECOND_CONNECTION];

    await logic.modelSelection.refreshProviderRuntimeConnection();

    expect(listed).toEqual([SECOND_CONNECTION.id]);
    expect(
      Object.keys(
        settingsSaves.at(-1)?.aiChat.config.providerRuntime.connections ?? {},
      ),
    ).toEqual([PROVIDER_CONNECTION_ID, SECOND_CONNECTION.id]);
    expect(providerModelState(logic.state)).toMatchInlineSnapshot(`
      {
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "connectionState": "configured",
        "loadError": null,
        "loadState": "success",
        "modelId": "gpt-6.1-terra",
        "modelIds": [
          "gpt-6.1-terra",
        ],
      }
    `);
  });

  it("loads the OpenRouter catalog of models that call tools", async () => {
    let refreshed = false;
    const { logic } = await setup({
      refreshOpenRouterModels: async () => {
        refreshed = true;
      },
      fetchOpenRouterModels: async () => (refreshed ? [CATALOG_MODEL] : []),
    });

    // The picker's Refresh of the OpenRouter rail refreshes the shared
    // catalog, then reads it.
    await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
    await vi.waitFor(
      () => expect(logic.state.availableModelsLoadState).not.toBe("running"),
      { timeout: 5000 },
    );

    expect({
      loadState: logic.state.availableModelsLoadState,
      modelIds: logic.state.availableModels.map((model) => model.id),
    }).toMatchInlineSnapshot(`
      {
        "loadState": "success",
        "modelIds": [
          "anthropic/claude-sonnet-4.5",
        ],
      }
    `);
  });

  it("shows and reports a failed OpenRouter catalog load", async () => {
    const { logic, capturedErrors } = await setup({
      refreshOpenRouterModels: async () => {
        throw new Error("Catalog is down");
      },
    });
    const errorCount = capturedErrors.length;

    // The picker's Refresh of the OpenRouter rail reloads the catalog.
    await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
    await vi.waitFor(
      () => expect(logic.state.availableModelsLoadState).not.toBe("running"),
      { timeout: 5000 },
    );

    expect({
      loadState: logic.state.availableModelsLoadState,
      loadError: logic.state.availableModelsLoadError,
    }).toMatchInlineSnapshot(`
      {
        "loadError": "Catalog is down",
        "loadState": "error",
      }
    `);
    expect(
      capturedErrors
        .slice(errorCount)
        .map((event) =>
          event.type === "captureError" ? event.options?.context : event.type,
        ),
    ).toMatchInlineSnapshot(`
      [
        "agent-chat-load-openrouter-catalog",
      ]
    `);
  });

  it("stores the discovered models and source when chat closes during initialization", async () => {
    const discovery = Promise.withResolvers<AiRuntimeModel[]>();
    const started = Promise.withResolvers<void>();
    const { logic, globalLogic, settingsSaves } = await setup({
      listConnectionModels: async () => {
        started.resolve();
        return discovery.promise;
      },
    });
    await logic.cleanup();
    await globalLogic.plugins.settings.updateSettingConfig("aiChat", {
      selectedModelSource: null,
      providerRuntime: { connectionId: null, connections: {} },
    });
    const opening = expect(logic.initialize()).rejects.toBeInstanceOf(
      InitializationCancelledError,
    );
    await started.promise;
    const closing = logic.cleanup();
    discovery.resolve([PROVIDER_MODEL]);
    await Promise.all([opening, closing]);
    const saved = settingsSaves.at(-1)?.aiChat.config;
    expect(
      saved?.providerRuntime.connections[PROVIDER_CONNECTION_ID]
        .availableModels,
    ).toEqual([PROVIDER_MODEL]);
    expect(saved?.selectedModelSource).toEqual({
      type: "provider_runtime",
      connectionId: PROVIDER_CONNECTION_ID,
    });
  });

  it("keeps the reopened chat's source when an older refresh finishes", async () => {
    const refresh = Promise.withResolvers<AiRuntimeModel[]>();
    const started = Promise.withResolvers<void>();
    let connections = [PROVIDER_CONNECTION];
    const { logic, globalLogic, settingsSaves } = await setup({
      listConnections: async () => connections,
      listConnectionModels: async () => {
        started.resolve();
        return refresh.promise;
      },
    });
    connections = [SECOND_CONNECTION];
    const loading = logic.modelSelection.refreshProviderRuntimeConnection();
    await started.promise;
    await logic.cleanup();
    connections = [PROVIDER_CONNECTION];
    await logic.initialize();
    await globalLogic.plugins.settings.updateSettingConfig("aiChat", {
      selectedModelSource: null,
    });
    refresh.resolve([PROVIDER_MODEL, FASTER_MODEL]);
    await loading;
    const saved = settingsSaves.at(-1)?.aiChat.config;
    expect(
      saved?.providerRuntime.connections[SECOND_CONNECTION.id].availableModels,
    ).toHaveLength(2);
    expect(saved?.selectedModelSource).toBeNull();
  });

  it("saves the source and both new accounts when the chat closes during the discovery", async () => {
    const firstModels = Promise.withResolvers<AiRuntimeModel[]>();
    const firstAsked = Promise.withResolvers<void>();
    let connections = [PROVIDER_CONNECTION];
    const { logic, settingsSaves } = await setup({
      listConnections: async () => connections,
      listConnectionModels: async (connectionId) => {
        if (connectionId !== SECOND_CONNECTION.id) return [FASTER_MODEL];
        firstAsked.resolve();
        return firstModels.promise;
      },
    });
    connections = [SECOND_CONNECTION, THIRD_CONNECTION];
    const savesAtStart = settingsSaves.length;

    const loading = logic.modelSelection.refreshProviderRuntimeConnection();
    await firstAsked.promise;
    await logic.cleanup();
    firstModels.resolve([PROVIDER_MODEL]);
    await loading;

    expect(
      settingsSaves.slice(savesAtStart).map(({ aiChat: { config } }) => ({
        selectedModelSource: config.selectedModelSource,
        connectionIds: Object.keys(config.providerRuntime.connections),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "connectionIds": [
            "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "b7d2e0c4-5f1a-4e8b-9c3d-2a6f0e9b1c47",
            "c1a9f3e5-7b2d-4c6e-8f0a-3d5b7e9c2f18",
          ],
          "selectedModelSource": null,
        },
        {
          "connectionIds": [
            "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "b7d2e0c4-5f1a-4e8b-9c3d-2a6f0e9b1c47",
            "c1a9f3e5-7b2d-4c6e-8f0a-3d5b7e9c2f18",
          ],
          "selectedModelSource": {
            "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "type": "provider_runtime",
          },
        },
      ]
    `);
  });

  it("saves one refresh of both accounts when the chat closes during the refresh", async () => {
    const firstModels = Promise.withResolvers<AiRuntimeModel[]>();
    const refreshed: string[] = [];
    const firstAsked = Promise.withResolvers<void>();
    let connections = [PROVIDER_CONNECTION];
    const { logic, settingsSaves } = await setup({
      listConnections: async () => connections,
      refreshConnectionModels: async (connectionId) => {
        refreshed.push(connectionId);
        if (connectionId !== PROVIDER_CONNECTION_ID) return [FASTER_MODEL];
        firstAsked.resolve();
        return firstModels.promise;
      },
    });
    connections = [PROVIDER_CONNECTION, SECOND_CONNECTION];
    const savesAtStart = settingsSaves.length;

    const refreshing =
      logic.modelSelection.refreshSelectedModelMetadata("codex");
    await firstAsked.promise;
    await logic.cleanup();
    firstModels.resolve([FASTER_MODEL, PROVIDER_MODEL]);
    await refreshing;

    const saves = settingsSaves.slice(savesAtStart);
    expect(refreshed).toEqual([PROVIDER_CONNECTION_ID, SECOND_CONNECTION.id]);
    expect(
      saves.map((settings) =>
        Object.entries(settings.aiChat.config.providerRuntime.connections).map(
          ([id, connection]) => ({
            id,
            modelIds: connection.availableModels.map((model) => model.id),
          }),
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        [
          {
            "id": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "modelIds": [
              "gpt-6.1-terra",
              "gpt-6.1-terra-mini",
            ],
          },
          {
            "id": "b7d2e0c4-5f1a-4e8b-9c3d-2a6f0e9b1c47",
            "modelIds": [
              "gpt-6.1-terra-mini",
            ],
          },
        ],
      ]
    `);
  });

  it("reports a failed account and saves the other one when the chat closes during the discovery", async () => {
    const firstModels = Promise.withResolvers<AiRuntimeModel[]>();
    const firstAsked = Promise.withResolvers<void>();
    let connections = [PROVIDER_CONNECTION];
    const { logic, settingsSaves, capturedErrors } = await setup({
      listConnections: async () => connections,
      listConnectionModels: async (connectionId) => {
        if (connectionId !== SECOND_CONNECTION.id) return [FASTER_MODEL];
        firstAsked.resolve();
        return firstModels.promise;
      },
    });
    connections = [SECOND_CONNECTION, THIRD_CONNECTION];
    const savesAtStart = settingsSaves.length;
    const errorCount = capturedErrors.length;

    const loading = logic.modelSelection.refreshProviderRuntimeConnection();
    await firstAsked.promise;
    await logic.cleanup();
    firstModels.reject(new Error("Account signed out"));
    await loading;

    expect({
      reported: capturedErrors
        .slice(errorCount)
        .map((event) =>
          event.type === "captureError" ? event.options?.context : event.type,
        ),
      savedConnectionIds: settingsSaves
        .slice(savesAtStart)
        .map(({ aiChat: { config } }) =>
          Object.keys(config.providerRuntime.connections),
        ),
    }).toMatchInlineSnapshot(`
      {
        "reported": [
          "agent-chat-load-provider-models",
        ],
        "savedConnectionIds": [
          [
            "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "c1a9f3e5-7b2d-4c6e-8f0a-3d5b7e9c2f18",
          ],
          [
            "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
            "c1a9f3e5-7b2d-4c6e-8f0a-3d5b7e9c2f18",
          ],
        ],
      }
    `);
  });
});
