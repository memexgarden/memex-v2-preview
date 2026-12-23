import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import { createDatabaseWriteLimitedFetch } from "./database-write-limited-fetch";

const LIMIT = 20;

/** A local server that holds each write until the test answers it. */
async function createDatabase() {
  const received: string[] = [];
  const open = new Map<string, ServerResponse>();
  const server = createServer((request, response) => {
    const row = request.url!.split("/").at(-1)!;
    received.push(row);
    open.set(row, response);
    response.once("close", () => open.delete(row));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = createDatabaseWriteLimitedFetch();
  return {
    received,
    open,
    answer: (row: string) => open.get(row)!.end("[]"),
    write: (row: string, signal?: AbortSignal) =>
      send(`${origin}/api/v1/rest/${row}`, { method: "POST", signal }),
    writeRequest: (row: string, signal: AbortSignal) =>
      send(
        new Request(`${origin}/api/v1/rest/${row}`, { method: "POST", signal }),
      ),
  };
}

type Database = Awaited<ReturnType<typeof createDatabase>>;

async function fillSlots(database: Database, first?: AbortSignal) {
  const writes = Array.from({ length: LIMIT }, (_, index) =>
    database.write(`row-${index}`, index === 0 ? first : undefined),
  );
  await vi.waitFor(() => expect(database.open.size).toBe(LIMIT));
  return writes;
}

const failure = (write: Promise<Response>) =>
  write.catch((error: unknown) => error);

test("an aborted write leaves the queue and is never sent", async () => {
  const database = await createDatabase();
  const writes = await fillSlots(database);
  const caller = new AbortController();
  const stopped = [
    failure(database.write("stopped-url", caller.signal)),
    failure(database.writeRequest("stopped-request", caller.signal)),
  ];
  const next = database.write("next");
  const reason = new Error("The migration stopped");

  caller.abort(reason);

  // All slots are still in use, so only the queue can answer these calls.
  expect(await Promise.all(stopped)).toEqual([reason, reason]);
  expect(database.open.size).toBe(LIMIT);
  database.answer("row-0");
  await vi.waitFor(() => expect(database.received).toContain("next"));
  for (const row of [...database.open.keys()]) database.answer(row);
  await Promise.all([...writes, next]);
  expect(database.received.filter((row) => row.startsWith("stopped"))).toEqual(
    [],
  );
});

test("queued writes start in order, one for each slot that opens", async () => {
  const database = await createDatabase();
  const caller = new AbortController();
  const [aborted, ...writes] = await fillSlots(database, caller.signal);
  const abortedOutcome = failure(aborted);
  const queued = ["first", "second", "third"].map((row) => database.write(row));

  caller.abort(new Error("The caller left"));
  await vi.waitFor(() => expect(database.received).toContain("first"));
  expect(await abortedOutcome).toMatchObject({ message: "The caller left" });
  expect(database.received).not.toContain("second");
  database.answer("row-1");
  await vi.waitFor(() => expect(database.received).toContain("second"));
  expect(database.received).not.toContain("third");
  database.answer("row-2");
  await vi.waitFor(() => expect(database.received).toContain("third"));

  for (const row of [...database.open.keys()]) database.answer(row);
  await Promise.all([...writes, ...queued]);
});
