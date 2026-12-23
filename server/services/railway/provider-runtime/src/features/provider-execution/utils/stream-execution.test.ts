import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import type { AiExecution } from "../../core/types";
import { sendRequest } from "../../core/utils/request-test-helpers";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import {
  createRecordedDatabase,
  eventRow,
  executionRow,
  testEncryption,
} from "../../provider-state/utils/test-recorded-database";
import { streamExecution } from "./stream-execution";
import { toolFreeRequest } from "./test-execution-coordinator-scenario";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/** A database server that leaves the read number `heldRead` without an answer. */
async function setup(heldRead: number) {
  let reads = 0;
  const held = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const database = createServer((request, response) => {
    reads += 1;
    if (reads === heldRead) {
      response.once("close", aborted.resolve);
      held.resolve();
      return;
    }
    const isExecution = request.url!.includes("ai_runtime_executions");
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(isExecution ? executionRow() : [eventRow()]));
  });
  servers.push(database.listen(0, "127.0.0.1"));
  await once(database, "listening");
  const { port } = database.address() as AddressInfo;
  const storage = new AiRuntimeStorage({
    db: createClient(`http://127.0.0.1:${port}`, "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    encryption: testEncryption,
  });
  const finished = Promise.withResolvers<void>();
  const runtime = createServer((request, response) => {
    void runRuntimeEffect(
      streamExecution({
        request,
        response,
        userId: "user-1",
        executionId: "execution-1",
        after: 0,
        executionRequests: storage,
        eventPublisher: new DurableEventPublisher(storage),
        storage,
      }),
    ).then(finished.resolve, finished.reject);
  });
  return {
    reader: sendRequest(runtime, "GET", "/stream"),
    held: held.promise,
    aborted: aborted.promise,
    finished: finished.promise,
    countReads: () => reads,
  };
}

it.each([
  ["the execution", 1],
  ["the first page of events", 2],
  ["a later page of events", 3],
])(
  "stops reading %s from the database when the reader disconnects",
  async (_read, heldRead) => {
    const stream = await setup(heldRead);
    await stream.held;
    stream.reader.response.destroy();
    await stream.aborted;
    await stream.finished;
    expect(stream.countReads()).toBe(heldRead);
    expect(stream.reader.chunks).toEqual([]);
  },
);

it("replays an event that the database saves while the replay is read", async () => {
  const database = createRecordedDatabase([
    { table: "rpc/append_ai_runtime_event", data: eventRow() },
    { table: "ai_runtime_events", data: [] },
  ]);
  const storage = new AiRuntimeStorage({
    db: database.db,
    encryption: testEncryption,
  });
  const publisher = new DurableEventPublisher(storage);
  const listEvents = storage.listEvents.bind(storage);
  vi.spyOn(storage, "listEvents").mockImplementation(async (...args) => {
    const rows = await listEvents(...args);
    // The answer of the save arrives before the answer of this read.
    await publisher.flush("execution-1");
    return rows;
  });
  publisher.appendLive({
    execution: {
      id: "execution-1",
      userId: "user-1",
      provider: "codex",
      request: toolFreeRequest(),
    } as AiExecution,
    payload: { type: "status", status: "running" },
  });
  const replay = await publisher.listAfter("user-1", "execution-1", 0);
  expect(replay.map((event) => [event.sequence, event.type])).toEqual([
    [1, "status"],
  ]);
});
