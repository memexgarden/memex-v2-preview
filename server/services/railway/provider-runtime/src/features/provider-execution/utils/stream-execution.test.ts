import { createServer } from "node:http";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { sendRequest } from "../../core/utils/request-test-helpers";
import { RuntimeEncryption } from "../../core/utils/encryption";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { resolveExecutionFailure } from "./execution-failure";
import { streamExecution } from "./stream-execution";
import { toolFreeRequest } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const encryption = new RuntimeEncryption("stream-execution-test");
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

/** A running execution. The storage sends its requests through `send`. */
async function setup(send = database.answer) {
  const storage = new AiRuntimeStorage({
    db: database.connect(send),
    encryption,
  });
  const userId = await database.createUser();
  const [{ id: executionId }] = await database.query<{ id: string }>(
    `with connection as (
       insert into public.ai_runtime_connections
         (user_id, provider, auth_mode, credential_ciphertext, credential_iv, status, capabilities)
       values ($1, 'codex', 'subscription', '', '', 'connected', '{"provider": "codex"}')
       returning id
     )
     insert into public.ai_runtime_executions
       (user_id, connection_id, task_kind, status, input, runtime_version, adapter_version)
     select $1, id, 'chat', 'running', $2::jsonb, 'test', 'test' from connection
     returning id`,
    [userId, JSON.stringify(toolFreeRequest())],
  );
  return { storage, userId, executionId };
}

it.each([
  ["the execution", 1],
  ["the first page of events", 2],
  ["a later page of events", 3],
])(
  "stops reading %s from the database when the reader disconnects",
  async (_read, heldRead) => {
    let reads = 0;
    let counting = false;
    const held = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const { storage, userId, executionId } = await setup((request) => {
      if (!counting) return database.answer(request);
      reads += 1;
      if (reads !== heldRead) return database.answer(request);
      held.resolve();
      return new Promise((_resolve, reject) =>
        request.signal.addEventListener("abort", () => {
          cancelled.resolve();
          reject(request.signal.reason);
        }),
      );
    });
    await runRuntimeEffect(
      storage.appendEvent({
        execution: await runRuntimeEffect(
          storage.getExecution(userId, executionId),
        ),
        payload: { type: "status", status: "running" },
      }),
    );
    counting = true;
    const finished = Promise.withResolvers<void>();
    const runtime = createServer((request, response) => {
      void runRuntimeEffect(
        streamExecution({
          request,
          response,
          userId,
          executionId,
          after: 0,
          executionRequests: storage,
          eventPublisher: new DurableEventPublisher(
            storage,
            createRuntimeScope(),
          ),
          storage,
        }),
      ).then(finished.resolve, finished.reject);
    });

    const reader = sendRequest(runtime, "GET", "/stream");
    await held.promise;
    reader.response.destroy();

    await cancelled.promise;
    await finished.promise;
    expect(reads).toBe(heldRead);
    expect(reader.chunks).toEqual([]);
  },
);

it("replays an event that the database saves while the replay is read", async () => {
  let publisher: DurableEventPublisher | undefined;
  const readAnswered = Promise.withResolvers<void>();
  const { storage, userId, executionId } = await setup(async (request) => {
    if (!publisher) return database.answer(request);
    if (request.method === "POST") {
      await readAnswered.promise;
      return database.answer(request);
    }
    // The database answers the read, saves the event, and then the answer of
    // the read arrives.
    const answer = await database.answer(request);
    readAnswered.resolve();
    await publisher.flush(executionId);
    return answer;
  });
  const execution = await runRuntimeEffect(
    storage.getExecution(userId, executionId),
  );
  publisher = new DurableEventPublisher(storage, createRuntimeScope());
  publisher.appendLive({
    execution,
    payload: { type: "status", status: "running" },
  });

  const replay = await runRuntimeEffect(
    publisher.listAfter(userId, executionId, 0),
  );

  expect(replay.map((event) => [event.sequence, event.type])).toEqual([
    [1, "status"],
  ]);
  expect(
    await database.query(
      "select sequence, event_type from public.ai_runtime_events where execution_id = $1",
      [executionId],
    ),
  ).toEqual([{ sequence: 1, event_type: "status" }]);
});

it("ends the stream of a failed run when an earlier event was not saved", async () => {
  let failsNextSave = false;
  const { storage, userId, executionId } = await setup((request) => {
    if (failsNextSave && request.url.includes("append_ai_runtime_event")) {
      failsNextSave = false;
      return Promise.reject(new TypeError("fetch failed"));
    }
    return database.answer(request);
  });
  const execution = await runRuntimeEffect(
    storage.getExecution(userId, executionId),
  );
  const publisher = new DurableEventPublisher(storage, createRuntimeScope());
  const runtime = createServer((request, response) => {
    void runRuntimeEffect(
      streamExecution({
        request,
        response,
        userId,
        executionId,
        after: 0,
        executionRequests: storage,
        eventPublisher: publisher,
        storage,
      }),
    );
  });
  const subscribe = vi.spyOn(publisher, "subscribe");
  const reader = sendRequest(runtime, "GET", "/stream");
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalled(), 10_000);

  failsNextSave = true;
  publisher.appendLive({
    execution,
    payload: { type: "status", status: "running" },
  });
  const { executionError } = resolveExecutionFailure({
    error: await publisher.flush(executionId).catch((error: unknown) => error),
    stderrTail: "",
    providerErrorMessage: "",
    cancellationPending: false,
    hasUnresolvedToolCalls: false,
  });
  await expect(
    publisher.append({
      execution,
      payload: { type: "error", error: executionError },
    }),
  ).rejects.toThrow("fetch failed");

  await reader.finished;
  expect(
    reader.chunks
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).type),
  ).toEqual(["status", "error"]);
});
