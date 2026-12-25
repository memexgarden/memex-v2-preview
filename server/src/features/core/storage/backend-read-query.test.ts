import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit, Result } from "effect";
import { Pool } from "pg";
import { expect, it, onTestFinished } from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { BackendDatabase } from "../database/database";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../utils/boundary-effect";
import { createTestBackend, type TestBackend } from "../tests/api";
import { MemexServicesStorage } from "../../memex-services/storage/memex-services-storage";
import {
  readDirectPgEffect,
  readPostgrestEffect,
  runDirectPgReadTransaction,
} from "./backend-read-query";

/** A proxy to the real gateway that holds a read response and a write request. */
async function gatedServiceClient(backend: TestBackend) {
  const readHeld = Promise.withResolvers<void>();
  const readClosed = Promise.withResolvers<void>();
  const writeStarted = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const reads: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const isWrite = request.url?.endsWith("/memex_connect_self_hosted_cloud");
    if (isWrite) {
      writeStarted.resolve();
      await releaseWrite.promise;
    }
    const headers = new Headers(request.headers as Record<string, string>);
    for (const name of ["host", "connection", "content-length"])
      headers.delete(name);
    const upstream = await fetch(new URL(request.url!, backend.stack.baseUrl), {
      method: request.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    if (isWrite) {
      response.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") ?? "",
      });
      response.end(body);
      return;
    }
    // The real answer is ready. Only the client can end this read now.
    response.on("close", () => readClosed.resolve());
    reads.push(request.url!);
    readHeld.resolve();
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    releaseWrite.resolve();
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const db = createClient<BackendDatabase>(
    origin,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(fetch, [origin]) },
    },
  );
  return { db, reads, readHeld, readClosed, writeStarted, releaseWrite };
}

it("interrupts a PostgREST backend read without cancelling a submitted write", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const gate = await gatedServiceClient(backend);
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
  await gate.readHeld.promise;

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
  await gate.readClosed.promise;

  gate.releaseWrite.resolve();
  await pendingWrite;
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
  const read = readDirectPgEffect({
    getPool: () => {
      poolCalls += 1;
      return Effect.die("Pool must not be acquired after abort");
    },
    run: async () => "unreachable",
  });

  await expect(
    runBoundaryEffect(read, { signal: AbortSignal.abort() }),
  ).rejects.toBeInstanceOf(RequestCancelledError);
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
    getPool: () => Effect.succeed(pool),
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
      getPool: () => Effect.succeed(pool),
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
      getPool: () => Effect.succeed(pool),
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
      getPool: () => Effect.fail(failure),
      onError: (error) => reported.push(error),
      run: async () => "unreachable",
    }),
  );

  expect(Exit.isFailure(exit)).toBe(true);
  expect(reported).toEqual([failure]);
});
