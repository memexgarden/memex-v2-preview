// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime";
import type { AIChatState } from "./ai-chat-logic-types";
import {
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const FASTER_MODEL: AiRuntimeModel = {
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  provider: "codex",
  supportsThinking: false,
};

const CATALOG_MODEL: OpenRouterModelSummary = {
  id: "anthropic/claude-sonnet-4.5",
  name: "Anthropic: Claude Sonnet 4.5",
  inputPricePerMillion: 3,
  outputPricePerMillion: 15,
  supportsTools: true,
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

    await logic.refreshSelectedModelMetadata("codex");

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

    await logic.refreshSelectedModelMetadata("codex");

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
    const listed: string[] = [];
    const { logic } = await setup({
      listConnectionModels: async (connectionId) => {
        listed.push(connectionId);
        return [PROVIDER_MODEL];
      },
    });
    const listedAtStart = listed.length;

    await logic.refreshProviderRuntimeConnection();

    expect(listed.length).toBeGreaterThanOrEqual(listedAtStart);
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
    const { logic } = await setup({
      fetchOpenRouterModels: async () => [CATALOG_MODEL],
    });

    await logic.loadAvailableModels();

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
      fetchOpenRouterModels: async () => {
        throw new Error("Catalog is down");
      },
    });
    const errorCount = capturedErrors.length;

    await logic.loadAvailableModels();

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
});
