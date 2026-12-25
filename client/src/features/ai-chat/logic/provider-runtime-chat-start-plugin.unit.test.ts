import { Effect } from "effect";
import { expect, it } from "vitest";
import type { AiExecutionStartRequest } from "@app/common/features/ai-runtime/services/types";
import { buildExecution } from "../ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { ProviderRuntimeChatStartPlugin } from "./provider-runtime-chat-start-plugin";

const message: Parameters<ProviderRuntimeChatStartPlugin["start"]>[0] = {
  prepareReferences: async () => ({
    contentEntityIds: [],
    contentEntities: [],
    contentProcessingRequestIds: [],
    hydratedReferenceIdMap: {},
    selectorContentEntityIds: [],
    sources: [],
    annotations: [],
  }),
  execution: {
    version: 1,
    executionId: "execution",
    userId: "user",
    taskKind: "chat",
    input: { type: "text", text: "Hello" },
    instructionProfile: { id: "memex_ai_chat", version: "1", instructions: "" },
    workspace: { files: [] },
    toolPolicy: { approval: "writes_and_external" },
    mcpPolicy: { memexGatewayEnabled: true, servers: [] },
    resultContract: { type: "text" },
  },
};

it("starts a message once when its view asks two times", async () => {
  const requests: AiExecutionStartRequest[] = [];
  const starts = new ProviderRuntimeChatStartPlugin({
    requireAccount: () => Effect.void,
    startExecution: async (request) => {
      requests.push(request);
      return buildExecution(request, request.executionId);
    },
    onFailure: () => {},
  });

  const [first, second] = await Promise.all([
    starts.start(message),
    starts.start(message),
  ]);

  expect(requests).toHaveLength(1);
  expect(second).toBe(first);
});

it("starts nothing and reports the message when the background closes during the preparation", async () => {
  const requests: AiExecutionStartRequest[] = [];
  const failures: string[] = [];
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const starts = new ProviderRuntimeChatStartPlugin({
    requireAccount: () => Effect.void,
    startExecution: async (request) => {
      requests.push(request);
      return buildExecution(request, request.executionId);
    },
    onFailure: (executionId) => failures.push(executionId),
  });
  await starts.initialize();
  const started = starts.start({
    ...message,
    prepareReferences: async () => {
      reached.resolve();
      await release.promise;
      return message.prepareReferences();
    },
  });
  await reached.promise;
  await starts.cleanup();
  release.resolve();

  await expect(started).rejects.toThrow();
  expect(requests).toEqual([]);
  expect(failures).toEqual(["execution"]);
});
