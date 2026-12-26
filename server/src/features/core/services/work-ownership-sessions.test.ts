import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import { resolveTestStack } from "../tests";
import { PostgresWorkOwnershipService } from "./postgres-work-ownership-service";

/** A session whose end takes a moment, as on a loaded database. */
class SlowToEndClient extends Client {
  override end(): Promise<void>;
  override end(callback: (error: Error) => void): void;
  override end(callback?: (error: Error) => void): Promise<void> | void {
    if (callback) return super.end(callback);
    return delay(100).then(() => super.end());
  }
}

async function setUp() {
  const { databaseUrl } = await resolveTestStack();
  const admin = new Client({ connectionString: databaseUrl });
  await admin.connect();
  onTestFinished(() => admin.end());
  const errors: unknown[] = [];
  const createProcess = () => {
    const applicationName = `ownership-${randomUUID()}`;
    const owner = new PostgresWorkOwnershipService({
      createClient: async () =>
        new SlowToEndClient({
          connectionString: databaseUrl,
          application_name: applicationName,
        }),
      onError: (error) => errors.push(error),
      idleCloseMs: 0,
    });
    const loseSession = () =>
      admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1",
        [applicationName],
      );
    /** Reads the locks without taking one, which could get in the way. */
    const waitForLock = () =>
      vi.waitFor(
        async () => {
          const { rows } = await admin.query(
            "select 1 from pg_locks join pg_stat_activity using (pid) where application_name = $1 and locktype = 'advisory' and granted",
            [applicationName],
          );
          expect(rows).toHaveLength(1);
        },
        { timeout: 5_000 },
      );
    return { owner, loseSession, waitForLock };
  };
  return { createProcess, errors, key: `test:${randomUUID()}` };
}

it("takes the lock of running work back after the session is lost", async () => {
  const { createProcess, errors, key } = await setUp();
  const working = createProcess();
  const starting = createProcess();
  const work = new AbortController();
  const live = Effect.runPromiseExit(working.owner.hold(key, Effect.never), {
    signal: work.signal,
  });
  const resume = () =>
    Effect.runPromise(starting.owner.runIfFree(key, Effect.succeed("resumed")));
  await working.waitForLock();
  expect(await resume()).toEqual({ acquired: false });

  await working.loseSession();
  await vi.waitFor(() => expect(errors).not.toHaveLength(0));
  await working.waitForLock();
  expect(await resume()).toEqual({ acquired: false });

  work.abort();
  await live;
  expect(await resume()).toEqual({ acquired: true, result: "resumed" });
});

it("can resume work directly after it waited for the old process", async () => {
  const { createProcess, key } = await setUp();
  const { owner } = createProcess();
  expect(
    await Effect.runPromise(
      owner
        .waitUntilFree(key)
        .pipe(Effect.andThen(owner.runIfFree(key, Effect.succeed("resumed")))),
    ),
  ).toEqual({ acquired: true, result: "resumed" });
});
