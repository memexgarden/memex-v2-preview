import { Effect, Exit, Scope } from "effect";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import { resolveTestStack } from "../../core/tests";
import { BackgroundWorkerLockService } from "./background-worker-lock-service";

async function setUp() {
  const { databaseUrl } = await resolveTestStack();
  const applicationName = `lock-${randomUUID()}`;
  const admin = new Client({ connectionString: databaseUrl });
  await admin.connect();
  onTestFinished(() => admin.end());
  const errors: Error[] = [];
  const service = new BackgroundWorkerLockService({
    createClient: () =>
      new Client({
        connectionString: databaseUrl,
        application_name: applicationName,
      }),
  });
  const countSessions = async () => {
    const { rows } = await admin.query<{ count: number }>(
      "select count(*)::int as count from pg_stat_activity where application_name = $1",
      [applicationName],
    );
    return rows[0]?.count;
  };
  const params = {
    lockName: `test:${randomUUID()}`,
    onClientError: (error: Error) => errors.push(error),
  };
  return { service, params, countSessions, errors };
}

it("frees the lock when a stop interrupts the job", async () => {
  const { service, params, countSessions, errors } = await setUp();
  const stop = new AbortController();
  const started = vi.fn();
  const running = Effect.runPromiseExit(
    service.runExclusive({
      ...params,
      job: Effect.sync(started).pipe(Effect.andThen(Effect.never)),
    }),
    { signal: stop.signal },
  );
  await vi.waitFor(() => expect(started).toHaveBeenCalled());
  const tryRun = () =>
    Effect.runPromise(
      service.runExclusive({ ...params, job: Effect.succeed("done") }),
    );
  expect(await tryRun()).toEqual({ acquired: false });

  stop.abort();
  expect(Exit.hasInterrupts(await running)).toBe(true);
  await vi.waitFor(async () => expect(await countSessions()).toBe(0));
  expect(await tryRun()).toEqual({ acquired: true, result: "done" });
  expect(errors).toEqual([]);
});

it("holds the process lock until its scope closes, and can stop waiting", async () => {
  const { service, params, countSessions, errors } = await setUp();
  const oldProcess = Scope.makeUnsafe();
  const wait = (scope: Scope.Scope, signal?: AbortSignal) =>
    Effect.runPromiseExit(
      service.waitForPredecessor(params).pipe(Scope.provide(scope)),
      { signal },
    );
  const close = (scope: Scope.Closeable) =>
    Effect.runPromise(Scope.close(scope, Exit.void));
  await wait(oldProcess);

  // Postgres sees the end of a waiting session only when it gets the lock. A
  // process that stopped during its wait must then pass the lock on.
  const stopped = Scope.makeUnsafe();
  const stop = new AbortController();
  const stoppedWait = wait(stopped, stop.signal);
  await vi.waitFor(async () => expect(await countSessions()).toBe(2));
  stop.abort();
  await stoppedWait;
  await close(stopped);

  const newProcess = Scope.makeUnsafe();
  const ended = vi.fn();
  const newWait = wait(newProcess).then(ended);
  await vi.waitFor(async () => expect(await countSessions()).toBe(3));
  expect(ended).not.toHaveBeenCalled();
  await close(oldProcess);
  await newWait;
  await close(newProcess);
  await vi.waitFor(async () => expect(await countSessions()).toBe(0));
  expect(errors).toEqual([]);
});
