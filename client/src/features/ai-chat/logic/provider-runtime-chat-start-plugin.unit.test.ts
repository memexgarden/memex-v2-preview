import { Effect } from "effect";
import { expect, it } from "vitest";
import type { AiExecutionStartRequest } from "@app/common/features/ai-runtime/services/types";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { buildExecution } from "../ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { ProviderRuntimeChatStartPlugin } from "./provider-runtime-chat-start-plugin";

const message: Parameters<ProviderRuntimeChatStartPlugin["start"]>[0] = {
  prepareReferences: Effect.succeed({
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
    Effect.runPromise(starts.start(message)),
    Effect.runPromise(starts.start(message)),
  ]);

  expect(requests).toHaveLength(1);
  expect(second).toBe(first);
});

it("starts nothing when the background closes during the preparation", async () => {
  const requests: AiExecutionStartRequest[] = [];
  const failures: unknown[] = [];
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const background = new AbortController();
  const starts = new ProviderRuntimeChatStartPlugin({
    requireAccount: () => Effect.void,
    startExecution: async (request) => {
      requests.push(request);
      return buildExecution(request, request.executionId);
    },
    onFailure: (error) => failures.push(error),
  });
  const send = () =>
    runRpcRead(
      starts.start({
        ...message,
        prepareReferences: Effect.promise(() => {
          reached.resolve();
          return release.promise;
        }).pipe(Effect.andThen(message.prepareReferences)),
      }),
      background.signal,
    );
  const calls = Promise.allSettled([send(), send()]);
  await reached.promise;
  background.abort();
  release.resolve();

  const reason: unknown = background.signal.reason;
  expect(await calls).toEqual([
    { status: "rejected", reason },
    { status: "rejected", reason },
  ]);
  expect(requests).toEqual([]);
  expect(failures).toEqual([]);
});

it("prevents a start during the preparation, and says when it is too late", async () => {
  const requests: AiExecutionStartRequest[] = [];
  const answer = Promise.withResolvers<void>();
  const starts = new ProviderRuntimeChatStartPlugin({
    requireAccount: () => Effect.void,
    startExecution: async (request) => {
      requests.push(request);
      await answer.promise;
      return buildExecution(request, request.executionId);
    },
    onFailure: () => {},
  });

  const prepared = Promise.withResolvers<void>();
  const prevented = Effect.runPromise(
    starts.start({
      ...message,
      prepareReferences: Effect.promise(() => prepared.promise).pipe(
        Effect.andThen(message.prepareReferences),
      ),
    }),
  );
  expect(starts.stop("execution")).toBe(true);
  prepared.resolve();
  expect(await prevented).toBeNull();
  expect(requests).toEqual([]);

  const started = Effect.runPromise(starts.start(message));
  await expect.poll(() => requests).toHaveLength(1);
  expect(starts.stop("execution")).toBe(false);
  answer.resolve();
  expect((await started)?.execution.id).toBe("execution");
});
