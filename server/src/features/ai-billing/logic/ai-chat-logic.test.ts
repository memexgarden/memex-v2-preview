import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { llmRequestNonStreaming } from "../../ai-chat/handlers/chat";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createAiChatWorkflow } from "../../core/live/create-ai-model-workflows";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { OpenRouterChatLogic } from "../../open-router/logic/open-router-chat-logic";
import { OpenRouterService } from "../../open-router/services/open-router-service";

const USER_ID = "00000000-0000-4000-8000-000000000001";

/** Real handler, Logic and request code. The storage and OpenRouter are local. */
async function setUp({
  status = 200,
  readStatus = async () => {},
  failDispatch = async () => {},
}: {
  status?: number;
  readStatus?: () => Promise<void>;
  failDispatch?: () => Promise<void>;
} = {}) {
  const asked = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  let requestCount = 0;
  const server = createServer((_request, response) => {
    requestCount += 1;
    response.on("close", () => closed.resolve());
    asked.resolve();
    void answer.promise.then(() =>
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(
            status === 200
              ? { choices: [{ message: { content: "answer" } }] }
              : { error: { message: "refused" } },
          ),
        ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    answer.resolve();
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const chat = new OpenRouterChatLogic({
    storage: {},
    services: {
      openRouterChat: new OpenRouterService({
        apiKey: "server-key",
        chatCompletionsUrl: `http://127.0.0.1:${port}/chat/completions`,
      }),
    },
    billingGateway: {
      beforeDispatch: () => Effect.succeed({}),
      failDispatch: () =>
        Effect.promise(failDispatch).pipe(Effect.uninterruptible),
    },
  });
  const controller = new AbortController();
  const deps = {
    userId: USER_ID,
    request: new Request("http://functions.test", {
      method: "POST",
      signal: controller.signal,
    }),
    aiChatWorkflow: createAiChatWorkflow({
      storage: {
        openRouterCredentials: {
          getCredentialStatus: async () => {
            await readStatus();
            return { configured: true, valid: true };
          },
        },
        user: { getEntitlementResolution: async () => ({ status: "missing" }) },
      } as never,
      services: {
        openRouter: {
          chat: (options: Parameters<typeof chat.chat>[0]) =>
            runBoundaryEffect(chat.chat(options), { signal: options.signal }),
        },
      } as never,
    }),
  } as unknown as FunctionHandlerDeps;
  return {
    asked: asked.promise,
    closed: closed.promise,
    answer: () => answer.resolve(),
    leave: () => controller.abort(),
    getRequestCount: () => requestCount,
    ask: () =>
      llmRequestNonStreaming(
        {
          messages: [{ role: "user", content: "question" }],
          modelSelection: { kind: "auto" },
        } as Parameters<typeof llmRequestNonStreaming>[0],
        deps,
      ),
  };
}

it("answers a caller that stays", async () => {
  const chat = await setUp();
  chat.answer();
  await expect(chat.ask()).resolves.toBe("answer");
});

it("names the balance of the user's own key when OpenRouter refuses it", async () => {
  const chat = await setUp({ status: 402 });
  chat.answer();
  await expect(chat.ask()).rejects.toThrow(/OpenRouter/);
  expect(chat.getRequestCount()).toBe(1);
});

it("sends no paid request for a caller that left during the reads", async () => {
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const chat = await setUp({
    readStatus: () => {
      reading.resolve();
      return release.promise;
    },
  });
  chat.answer();
  const outcome = chat.ask().catch((error: unknown) => error);
  await reading.promise;
  chat.leave();
  release.resolve();
  expect(await outcome).toBeInstanceOf(RequestCancelledError);
  expect(chat.getRequestCount()).toBe(0);
});

it("ends the paid request of a caller that leaves", async () => {
  const chat = await setUp();
  const outcome = chat.ask().catch((error: unknown) => error);
  await chat.asked;
  chat.leave();
  await chat.closed;
  expect(await outcome).toBeInstanceOf(RequestCancelledError);
  expect(chat.getRequestCount()).toBe(1);
});

it("waits for the record of a refused key when the caller leaves", async () => {
  const recording = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const events: string[] = [];
  const chat = await setUp({
    status: 401,
    failDispatch: async () => {
      recording.resolve();
      await release.promise;
      events.push("recorded");
    },
  });
  chat.answer();
  const outcome = chat.ask().then(
    () => events.push("ended"),
    () => events.push("ended"),
  );
  await recording.promise;
  chat.leave();
  await new Promise((resolve) => setTimeout(resolve, 20));
  release.resolve();
  await outcome;
  expect(events).toEqual(["recorded", "ended"]);
});
