import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it } from "vitest";
import { sendRequest } from "../../core/utils/request-test-helpers";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import {
  eventRow,
  executionRow,
  testEncryption,
} from "../../provider-state/utils/test-recorded-database";
import { streamExecution } from "./stream-execution";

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
