import { afterAll, beforeAll, expect, it } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import { openIsolatedDatabase } from "../utils/test-isolated-database";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

/** A stored run. `holdNext` keeps its next request away from the database. */
async function setup() {
  let hold: ((request: Request) => Promise<void>) | undefined;
  const stored = await createStoredRequest(database, {
    send: async (request) => {
      const wait = hold;
      hold = undefined;
      await wait?.(request);
      return database.answer(request);
    },
  });
  const { storage, userId, request } = stored;
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  const execution = await runRuntimeEffect(
    storage.createExecution({ request, connection, session }),
  );
  const holdNext = () => {
    const reached = Promise.withResolvers<Request>();
    const release = Promise.withResolvers<void>();
    hold = (held) => {
      reached.resolve(held);
      return release.promise;
    };
    return { reached: reached.promise, release: release.resolve };
  };
  return { ...stored, session, execution, holdNext };
}

it("ends a read when its caller stops", async () => {
  const { storage, userId, holdNext } = await setup();
  const caller = new AbortController();
  const read = holdNext();
  const result = runRuntimeEffect(storage.listConnections(userId), {
    signal: caller.signal,
  });
  const request = await read.reached;
  caller.abort();

  await expect(result).rejects.toThrow();
  expect(request.signal.aborted).toBe(true);
  read.release();
});

it("does not write a model catalog after its caller stops during the read", async () => {
  const { storage, userId, request, holdNext } = await setup();
  const caller = new AbortController();
  const read = holdNext();
  const result = runRuntimeEffect(
    storage.replaceConnectionModelCatalog({
      userId,
      connectionId: request.connectionId,
      catalog: { models: [] },
    }),
    { signal: caller.signal },
  );
  await read.reached;
  const write = holdNext();
  caller.abort();
  read.release();
  await expect(result).rejects.toThrow();

  const sent = await Promise.race([
    write.reached.then(({ method }) => method),
    new Promise((resolve) => setTimeout(resolve, 500, "nothing")),
  ]);
  expect(sent).toBe("nothing");
});

it("stores a status that was sent before its caller stops", async () => {
  const { storage, userId, execution, holdNext, storedExecution } =
    await setup();
  const caller = new AbortController();
  const write = holdNext();
  const result = runRuntimeEffect(
    storage.updateExecution({
      userId,
      executionId: execution.id,
      status: "running",
    }),
    { signal: caller.signal },
  );
  const request = await write.reached;
  caller.abort();
  await expect(result).rejects.toThrow();
  expect(request.signal.aborted).toBe(false);
  write.release();

  await expect.poll(storedExecution).toMatchObject({ status: "running" });
});

it("saves the message of a chat also when its caller stops during the save", async () => {
  const { storage, execution, session, holdNext, storedMessages } =
    await setup();
  const caller = new AbortController();
  const firstStep = holdNext();
  const result = runRuntimeEffect(
    storage.persistChatExecution({
      execution,
      session,
      assistantText: "",
      committedStateGeneration: session.stateGeneration,
      persistencePhase: "initial",
    }),
    { signal: caller.signal },
  );
  await firstStep.reached;
  caller.abort();
  firstStep.release();
  await Promise.allSettled([result]);

  expect((await storedMessages()).map(({ role }) => role)).toEqual(["user"]);
});
