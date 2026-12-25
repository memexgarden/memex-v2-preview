import { createClient } from "@supabase/supabase-js";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { createTestBackend } from "../../core/tests/api";
import { AgentRuntimeActionsLogic } from "./agent-runtime-actions-logic";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const threadId = crypto.randomUUID();
  const { error } = await user.client
    .from("content_entities")
    .insert({ id: threadId, type: "chatThread", user_id: user.id });
  if (error) throw error;
  const { error: libraryError } = await user.client
    .from("user_content_entities")
    .insert({ user_id: user.id, content_id: threadId });
  if (libraryError) throw libraryError;

  const createLogic = (storage = user.client) =>
    new AgentRuntimeActionsLogic({
      userId: user.id,
      storage: {
        aiChat: new AIChatStorage({ storage }),
        contentBodies: new ContentBodyStorage({
          objectStorage: {} as never,
          openObjectReads: () => {
            throw new Error("The test thread has no stored body");
          },
        }),
      },
    } as unknown as FunctionHandlerDeps);
  return { stack: backend.stack, user, threadId, createLogic };
}

it("gives a thread, and no thread for an ID that nothing has", async () => {
  const { threadId, createLogic } = await setup();
  const actions = createLogic();

  expect(await Effect.runPromise(actions.getThread(threadId))).toMatchObject({
    id: threadId,
    type: "chatThread",
  });
  for (const id of [crypto.randomUUID(), "not-a-thread"]) {
    expect(await Effect.runPromise(actions.getThread(id))).toBeNull();
    expect(await Effect.runPromise(actions.listThreadReferences(id))).toEqual(
      [],
    );
  }
});

it("reports a refused read and does not call it a missing thread", async () => {
  const { stack, threadId, createLogic } = await setup();
  const refused = createClient<CommonDatabase>(
    stack.baseUrl,
    stack.publishableKey,
    {
      accessToken: async () => "not-a-token",
      global: { fetch: withMemexApiRequests(fetch, [stack.baseUrl]) },
    },
  );
  const actions = createLogic(refused);

  await expect(
    Effect.runPromise(actions.getThread(threadId)),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^PGRST/) });
  await expect(
    Effect.runPromise(actions.listThreadReferences(threadId)),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^PGRST/) });
});

it("stops the open read of a thread's references with its caller", async () => {
  const { stack, user, threadId, createLogic } = await setup();
  const held = Promise.withResolvers<AbortSignal>();
  // The answer to the read of the content row never comes.
  const holdContentRow: typeof fetch = (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (!pathname.endsWith("/content_entities")) return fetch(input, init);
    return new Promise((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason));
      held.resolve(signal ?? new AbortController().signal);
    });
  };
  const storage = createClient<CommonDatabase>(
    stack.baseUrl,
    stack.publishableKey,
    {
      accessToken: async () => user.accessToken,
      global: { fetch: withMemexApiRequests(holdContentRow, [stack.baseUrl]) },
    },
  );

  const read = Effect.runFork(
    createLogic(storage).listThreadReferences(threadId),
  );
  const signal = await held.promise;
  await Effect.runPromise(Fiber.interrupt(read));

  expect(signal.aborted).toBe(true);
});
