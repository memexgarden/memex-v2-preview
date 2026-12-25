import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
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
  return { stack: backend.stack, db: backend.db, user, threadId, createLogic };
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

// Only a server between the caller and the real API can see that the caller
// closes its request while the database still works on it.
async function startGateway(params: {
  origin: string;
  beforeContentRow: () => Promise<void>;
}) {
  const contentRowClosed = Promise.withResolvers<{ answered: boolean }>();
  const gateway = createServer(async (incoming, response) => {
    const url = new URL(incoming.url ?? "/", params.origin);
    if (url.pathname.endsWith("/content_entities")) {
      response.once("close", () =>
        contentRowClosed.resolve({ answered: response.headersSent }),
      );
      await params.beforeContentRow();
    }
    const outgoing = request(
      url,
      {
        method: incoming.method,
        headers: { ...incoming.headers, host: url.host },
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    outgoing.on("error", () => response.destroy());
    incoming.pipe(outgoing);
  });
  onTestFinished(() => {
    gateway.close();
    gateway.closeAllConnections();
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const { port } = gateway.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    contentRowClosed: contentRowClosed.promise,
  };
}

it("stops the open read of a thread's references with its caller", async () => {
  const { stack, db, user, threadId, createLogic } = await setup();
  const blocker = await db.connect();
  // Also after a failure. The end of the connection gives the lock back.
  onTestFinished(() => blocker.release(true));
  const gateway = await startGateway({
    origin: stack.baseUrl,
    beforeContentRow: async () => {
      await blocker.query("begin");
      await blocker.query(
        "lock table public.content_entities in access exclusive mode",
      );
    },
  });
  const storage = createClient<CommonDatabase>(
    gateway.origin,
    stack.publishableKey,
    {
      accessToken: async () => user.accessToken,
      global: { fetch: withMemexApiRequests(fetch, [gateway.origin]) },
    },
  );

  const read = Effect.runFork(
    createLogic(storage).listThreadReferences(threadId),
  );
  await vi.waitFor(async () => {
    const { rows } = await db.query(
      `select 1 from pg_locks
        where relation = 'public.content_entities'::regclass and not granted`,
    );
    expect(rows).not.toHaveLength(0);
  }, 10_000);
  await Effect.runPromise(Fiber.interrupt(read));

  // Without a stop, the request stays open until the database gives an answer.
  expect(await gateway.contentRowClosed).toEqual({ answered: false });
  const { rows } = await blocker.query(
    `select granted from pg_locks
      where relation = 'public.content_entities'::regclass
        and pid = pg_backend_pid() and mode = 'AccessExclusiveLock'`,
  );
  expect(rows).toEqual([{ granted: true }]);
});
