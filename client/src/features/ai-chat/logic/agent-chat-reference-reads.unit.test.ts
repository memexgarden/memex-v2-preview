import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, onTestFinished } from "vitest";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { buildPersistedSteveJobsThread } from "../ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { steveJobsDConferenceLocalhostYoutubeEntity as video } from "../ui/test-fixtures/steve-jobs-d-conference-localhost-copy";
import { AgentChatBackgroundLogic } from "./agent-chat-background-logic";
import type { AgentChatBackgroundRemoteInterface } from "./types";

const thread = buildPersistedSteveJobsThread();

// The PostgREST answer to a thread ID that is not a UUID.
const INVALID_ID_ERROR = {
  code: "22P02",
  details: null,
  hint: null,
  message: 'invalid input syntax for type uuid: "not-a-thread"',
};

async function setup() {
  const reads: (AbortSignal | null | undefined)[] = [];
  const readStarted = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const user = Promise.withResolvers<{ uid: string }>();
  // The driver holds its response, also after the abort.
  const storage = createClient<CommonDatabase>(
    "http://127.0.0.1:54321",
    "local-anon-key",
    {
      auth: { persistSession: false },
      global: {
        fetch: (_input, init) => {
          reads.push(init?.signal);
          readStarted.resolve();
          return response.promise;
        },
      },
    },
  );
  const logic = new AgentChatBackgroundLogic({
    services: { auth: { getCurrentUser: () => user.promise } },
    storage: { aiChat: new AIChatStorage({ storage }) },
  } as unknown as ConstructorParameters<typeof AgentChatBackgroundLogic>[0]);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const transport = new DirectRpcTransport();
  onTestFinished(createRpcServer(transport, { aiChat: logic }));
  const { aiChat } = createRpcClient<{
    aiChat: AgentChatBackgroundRemoteInterface;
  }>(transport);
  return { aiChat, logic, reads, readStarted, response, user };
}

const settled = (result: Promise<unknown>) =>
  result.then(
    (value) => ({ value }),
    (error: unknown) => ({ isAbort: isAbortError(error) }),
  );

const nextTask = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("AgentChatBackgroundLogic.getThreadReferences", () => {
  it("starts no read for a caller that has already left", async () => {
    const { aiChat, reads, user } = await setup();
    user.resolve({ uid: thread.user_id! });

    const result = aiChat.getThreadReferences(thread.id, {
      signal: AbortSignal.abort(),
    });

    expect(await settled(result)).toEqual({ isAbort: true });
    expect(reads).toHaveLength(0);
  });

  it("starts no thread read when the caller leaves during the account lookup", async () => {
    const { aiChat, reads, user } = await setup();
    const caller = new AbortController();

    const result = aiChat.getThreadReferences(thread.id, {
      signal: caller.signal,
    });
    await nextTask();
    caller.abort();
    user.resolve({ uid: thread.user_id! });

    expect(await settled(result)).toEqual({ isAbort: true });
    await nextTask();
    expect(reads).toHaveLength(0);
  });

  it("stops the thread read with its caller", async () => {
    const { aiChat, reads, readStarted, user } = await setup();
    user.resolve({ uid: thread.user_id! });
    const caller = new AbortController();

    const result = aiChat.getThreadReferences(thread.id, {
      signal: caller.signal,
    });
    await readStarted.promise;
    caller.abort();

    expect(await settled(result)).toEqual({ isAbort: true });
    expect(reads.map((signal) => signal?.aborted)).toEqual([true]);
  });

  it("does not answer 'no references' when the module closes during the read", async () => {
    const { logic, reads, readStarted, response, user } = await setup();
    user.resolve({ uid: thread.user_id! });

    const result = logic.getThreadReferences(thread.id);
    await readStarted.promise;
    await logic.cleanup();
    response.reject(
      new DOMException("The operation was aborted.", "AbortError"),
    );

    expect(await settled(result)).toEqual({ isAbort: true });
    expect(reads.map((signal) => signal?.aborted)).toEqual([true]);
  });

  it("still answers null when the database refuses the read", async () => {
    const { aiChat, response, user } = await setup();
    user.resolve({ uid: thread.user_id! });
    response.resolve(Response.json(INVALID_ID_ERROR, { status: 400 }));

    expect(await aiChat.getThreadReferences("not-a-thread")).toBeNull();
  });

  it("still answers null when the account lookup fails", async () => {
    const { aiChat, reads, user } = await setup();
    user.reject(new Error("User is not authenticated"));

    expect(await aiChat.getThreadReferences(thread.id)).toBeNull();
    expect(reads).toHaveLength(0);
  });

  it("returns the references without the thread", async () => {
    const { aiChat, response, user } = await setup();
    user.resolve({ uid: thread.user_id! });
    response.resolve(Response.json([{ payload: thread }, { payload: video }]));

    const references = await aiChat.getThreadReferences(thread.id);

    expect(references?.map(({ id, type }) => ({ id, type }))).toEqual([
      { id: video.id, type: "youtube" },
    ]);
  });
});
