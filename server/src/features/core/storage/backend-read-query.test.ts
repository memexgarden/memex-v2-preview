import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit, Result } from "effect";
import { Pool } from "pg";
import { expect, it, onTestFinished } from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { BackendDatabase } from "../database/database";
import { createTestBackend, type TestBackend } from "../tests/api";
import { MemexServicesStorage } from "../../memex-services/storage/memex-services-storage";
import {
  readDirectPgEffect,
  readPostgrestEffect,
  runDirectPgReadTransaction,
} from "./backend-read-query";

function gatedServiceClient(backend: TestBackend) {
  const responseReady = Promise.withResolvers<AbortSignal | null | undefined>();
  const writeStarted = Promise.withResolvers<void>();
  const releaseResponse = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const reads: string[] = [];
  const request = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const client = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = String(input);
          if (url.endsWith("/memex_connect_self_hosted_cloud")) {
            writeStarted.resolve();
            await releaseWrite.promise;
            return request(input, init);
          }
          reads.push(url);
          // Hold a real response after the driver has observed the signal.
          const response = await request(input, { ...init, signal: null });
          responseReady.resolve(init?.signal);
          await releaseResponse.promise;
          return response;
        },
      },
    },
  );
  onTestFinished(() => {
    releaseResponse.resolve();
    releaseWrite.resolve();
  });
  return {
    db: client,
    reads,
    responseReady,
    writeStarted,
    releaseResponse,
    releaseWrite,
  };
}

it("interrupts a PostgREST backend read without cancelling a submitted write", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const gate = gatedServiceClient(backend);
  const services = new MemexServicesStorage({ db: gate.db });
  const tokenDigest = randomBytes(32).toString("hex");
  const instanceId = crypto.randomUUID();

  const read = services.resolveUserId(tokenDigest);
  expect(gate.reads).toHaveLength(0);

  const controller = new AbortController();
  let dependentWorkRan = false;
  const pendingRead = Effect.runPromiseExit(
    read.pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          dependentWorkRan = true;
        }),
      ),
    ),
    { signal: controller.signal },
  );
  const driverSignal = await gate.responseReady.promise;

  const pendingWrite = Effect.runPromise(
    services.connect({
      userId: user.id,
      instanceId,
      tokenDigest,
    }),
  );
  await gate.writeStarted.promise;

  controller.abort();
  const exit = await pendingRead;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(driverSignal?.aborted).toBe(true);

  gate.releaseWrite.resolve();
  await pendingWrite;
  gate.releaseResponse.resolve();
  expect(dependentWorkRan).toBe(false);

  const { rows } = await backend.db.query(
    "select user_id, instance_id from public.self_hosted_cloud_connections where token_digest = $1",
    [tokenDigest],
  );
  expect(rows).toEqual([{ user_id: user.id, instance_id: instanceId }]);
});

it("keeps original PostgREST failure details in the typed error channel", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const expected = await user.client
    .from("user_profiles")
    .select("id")
    .eq("id", user.email);
  expect(expected.error).toBeTruthy();

  const exit = await Effect.runPromiseExit(
    readPostgrestEffect((signal) =>
      user.client
        .from("user_profiles")
        .select("id")
        .eq("id", user.email)
        .abortSignal(signal),
    ),
  );
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit)) {
    const error = Cause.findError(exit.cause);
    expect(Result.isSuccess(error)).toBe(true);
    if (Result.isSuccess(error)) {
      expect(error.success).toEqual(expected.error);
    }
  }
});

it("does not acquire a direct pg pool when the signal is already aborted", async () => {
  let poolCalls = 0;
  const controller = new AbortController();
  controller.abort();

  const exit = await Effect.runPromiseExit(
    readDirectPgEffect({
      getPool: async () => {
        poolCalls += 1;
        throw new Error("Pool must not be acquired after abort");
      },
      run: async () => "unreachable",
    }),
    { signal: controller.signal },
  );

  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(poolCalls).toBe(0);
});

it("interrupts a direct pg read immediately while releasing the pooled connection after the active SQL finishes", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const pool = new Pool({
    connectionString: backend.stack.databaseUrl,
    max: 1,
  });
  onTestFinished(() => pool.end());

  const queryStarted = Promise.withResolvers<void>();
  const querySettled = Promise.withResolvers<void>();
  let dependentWorkRan = false;
  let reportedError: unknown;

  const slowRead = readDirectPgEffect({
    getPool: async () => pool,
    onError: (error) => {
      reportedError = error;
    },
    run: (client, signal) =>
      runDirectPgReadTransaction({
        client,
        signal,
        query: async (connection) => {
          queryStarted.resolve();
          try {
            const result = await connection.query<{ id: string }>(
              "SELECT id FROM public.user_profiles WHERE id = $1 AND pg_sleep(0.25) IS NOT NULL",
              [user.id],
            );
            return result.rows;
          } finally {
            querySettled.resolve();
          }
        },
      }),
  });

  const controller = new AbortController();
  const pending = Effect.runPromiseExit(
    slowRead.pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          dependentWorkRan = true;
        }),
      ),
    ),
    { signal: controller.signal },
  );

  await queryStarted.promise;
  controller.abort();

  const exit = await pending;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  await querySettled.promise;
  expect(dependentWorkRan).toBe(false);
  expect(reportedError).toBeUndefined();

  // The max: 1 pool must have its single connection released cleanly after rollback.
  const rows = await Effect.runPromise(
    readDirectPgEffect({
      getPool: async () => pool,
      run: (client, signal) =>
        runDirectPgReadTransaction({
          client,
          signal,
          query: async (connection) => {
            const result = await connection.query<{ id: string }>(
              "SELECT id FROM public.user_profiles WHERE id = $1",
              [user.id],
            );
            return result.rows;
          },
        }),
    }),
  );
  expect(rows).toEqual([{ id: user.id }]);
});

it("rolls back a direct pg transaction and skips the read query when aborted during setup", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const pool = new Pool({
    connectionString: backend.stack.databaseUrl,
    max: 1,
  });
  onTestFinished(() => pool.end());

  const controller = new AbortController();
  let queryRan = false;
  const exit = await Effect.runPromiseExit(
    readDirectPgEffect({
      getPool: async () => pool,
      run: (client, signal) =>
        runDirectPgReadTransaction({
          client,
          signal,
          setup: async (connection) => {
            await connection.query(
              "SELECT set_config('TimeZone', 'UTC', true)",
            );
            controller.abort();
          },
          query: async () => {
            queryRan = true;
            return [];
          },
        }),
    }),
    { signal: controller.signal },
  );

  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(queryRan).toBe(false);

  const followUp = await pool.query<{ id: string }>(
    "SELECT id FROM public.user_profiles WHERE id = $1",
    [user.id],
  );
  expect(followUp.rows).toEqual([{ id: user.id }]);
});

it("reports a failure to open the direct pg pool", async () => {
  const failure = new Error("Direct database URL is missing");
  const reported: unknown[] = [];

  const exit = await Effect.runPromiseExit(
    readDirectPgEffect({
      getPool: () => Promise.reject(failure),
      onError: (error) => reported.push(error),
      run: async () => "unreachable",
    }),
  );

  expect(Exit.isFailure(exit)).toBe(true);
  expect(reported).toEqual([failure]);
});
