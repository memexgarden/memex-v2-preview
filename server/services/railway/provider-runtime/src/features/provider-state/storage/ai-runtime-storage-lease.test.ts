import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SessionBusyError } from "../../core/utils/execution-state-errors";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import { openIsolatedDatabase } from "../utils/test-isolated-database";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

/** A stopped run that still holds the session, and the next run of the chat. */
async function setup() {
  const { storage, userId, request } = await createStoredRequest(database);
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  const start = (executionId: string) =>
    runRuntimeEffect(
      storage.startExecutionAttempt({
        userId,
        connectionId: connection.id,
        sessionId: session.id,
        executionId,
        expectedGeneration: session.stateGeneration,
        leaseToken: randomUUID(),
      }),
    );
  await runRuntimeEffect(
    storage.createExecution({ request, connection, session }),
  );
  await start(request.executionId);
  const cancel = (executionId: string) =>
    runRuntimeEffect(
      storage.updateExecution({ userId, executionId, status: "cancelled" }),
    );
  await cancel(request.executionId);
  const next = randomUUID();
  await runRuntimeEffect(
    storage.createExecution({
      request: { ...request, executionId: next },
      connection,
      session,
    }),
  );
  return {
    startNext: () => start(next),
    cancelNext: () => cancel(next),
    changeSession: (change: string) =>
      database.query(
        `update public.ai_runtime_sessions set ${change} where id = $1`,
        [session.id],
      ),
  };
}

it("reports a busy session while another run holds it", async () => {
  const { startNext, changeSession } = await setup();
  await expect(startNext()).rejects.toThrow(SessionBusyError);
  await changeSession("lease_expires_at = now() - interval '1 second'");
  await expect(startNext()).resolves.toBeDefined();
});

it.each([
  [
    "the saved state is newer",
    (run: Awaited<ReturnType<typeof setup>>) =>
      run.changeSession("state_generation = state_generation + 1"),
  ],
  [
    "the session is closed",
    (run: Awaited<ReturnType<typeof setup>>) =>
      run.changeSession("status = 'closed'"),
  ],
  [
    "the run itself was stopped",
    (run: Awaited<ReturnType<typeof setup>>) => run.cancelNext(),
  ],
])("reports the refusal of the database when %s", async (_case, change) => {
  const run = await setup();
  await change(run);
  await expect(run.startNext()).rejects.toThrow(
    "Session lease unavailable or generation is stale",
  );
});
