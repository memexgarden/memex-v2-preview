import { createServer, type RequestListener, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  installExpectedConsoleCallTracker,
  type ExpectedConsoleCall,
} from "@app/common/features/core/utils/expected-console";
import { createUserDataMigrationRunner } from "../../background-workers/workers/runners/user-data-migration";
import {
  createMigrationRecoveryLogic,
  createMigrationWorkerAdmin,
} from "../../core/live/create-migration-worker-admin";
import { createTestWorkOwnership } from "../../core/tests/test-work-ownership";
import {
  createTestMigration,
  PDF_CONTENT_ID,
  stopTestMigrationWorker,
  TEST_RUN_ID,
} from "../utils/test-migration-worker";

const realFetch = globalThis.fetch;
const SERVICE_ROLE_KEY = "service";
const RETRY_TOKEN = ["retry", "token"].join("-");
const WORKER_TOKEN = ["worker", "token"].join("-");
const serviceRole = { authorization: `Bearer ${SERVICE_ROLE_KEY}` };

afterEach(stopTestMigrationWorker);

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function expectConsole(expectations: readonly ExpectedConsoleCall[]) {
  const tracker = installExpectedConsoleCallTracker(expectations);
  onTestFinished(() => tracker.restore());
  return tracker;
}

function holdFirestore(
  backend: ReturnType<typeof createTestMigration>["backend"],
) {
  let arrived!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = backend.transport;
  backend.transport = async (input, init) => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (requestUrl.startsWith("https://firestore.googleapis.com/")) {
      arrived();
      await gate;
    }
    return original(input, init);
  };
  return {
    reached,
    release: () => {
      backend.transport = original;
      release();
    },
  };
}

async function startWorker({
  api,
  run,
}: {
  api?: RequestListener;
  run?: Parameters<typeof createTestMigration>[0];
} = {}) {
  const migration = createTestMigration(run);
  const { backend, workerOptions } = migration;
  vi.stubEnv(
    "V1_FIREBASE_SERVICE_ACCOUNT_JSON",
    workerOptions.serviceAccountJson,
  );
  vi.stubEnv("V1_FIREBASE_API_KEY", workerOptions.v1FirebaseApiKey);
  vi.stubEnv("V1_PDF_STORAGE_WORKER_URL", workerOptions.v1PdfStorageWorkerUrl);
  vi.stubEnv("MIGRATION_RETRY_TOKEN", RETRY_TOKEN);
  vi.stubEnv("MIGRATION_WORKER_TOKEN", WORKER_TOKEN);

  if (api) {
    const apiUrl = await listen(createServer(api));
    const original = backend.transport;
    backend.transport = (input, init) => {
      const requestUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (requestUrl.includes("/rest/rpc/get_migration_processing_summary")) {
        return realFetch(
          new URL("/api/v1/rest/rpc/get_migration_processing_summary", apiUrl),
          init,
        );
      }
      return original(input, init);
    };
  }

  const workOwnership = createTestWorkOwnership();
  const runner = createUserDataMigrationRunner({
    consoleLike: { log() {}, error() {} },
    recovery: createMigrationRecoveryLogic(),
    reportError: () => undefined,
    workOwnership,
  });
  onTestFinished(() => runner.stop());

  const { adminLogic, httpService } = createMigrationWorkerAdmin(runner);
  const url = await listen(
    httpService.createServer(
      (input) => adminLogic.execute(input),
      (token, payload) => adminLogic.startRun(token, payload),
    ),
  );

  const post = (
    path: string,
    body: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ) =>
    realFetch(`${url}${path}`, {
      method: "POST",
      headers,
      body,
      ...(signal ? { signal } : {}),
    });

  return {
    ...migration,
    runner,
    url,
    ping: async () => (await realFetch(`${url}/ping`)).status,
    post,
    migrateStoredPdfs: (
      body: string,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ) => post("/admin/migrate-stored-pdfs", body, headers, signal),
    retryFailedContent: (
      body: string,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ) => post("/admin/retry-failed-content", body, headers, signal),
    startRun: (body: string, headers: Record<string, string>) =>
      post("/admin/run-migration", body, headers),
  };
}

it("runs an admin operation through the real runner and answers 200", async () => {
  const worker = await startWorker();

  const response = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: TEST_RUN_ID,
    dryRun: true,
    projected: 1,
    selected: 1,
    succeeded: 0,
    failed: 0,
    failures: [],
  });
});

it("answers 409 when a database read fails with a defect", async () => {
  const logs = expectConsole([
    {
      method: "error",
      messageIncludes: "[user-data-migration-worker] Admin operation failed",
    },
  ]);
  const worker = await startWorker();
  const original = worker.backend.transport;
  worker.backend.transport = (input, init) => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (requestUrl.includes("user_data_migration_runs")) {
      return Promise.resolve(
        new Response(JSON.stringify({ message: "database down" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return original(input, init);
  };

  const response = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: expect.any(String),
  });
  logs.assertExpectedCalls();
});

it("answers 409 when Firestore fails", async () => {
  const logs = expectConsole([
    {
      method: "error",
      messageIncludes: "[user-data-migration-worker] Admin operation failed",
    },
  ]);
  const worker = await startWorker();
  worker.backend.routes.set("https://firestore.googleapis.com/", () => ({
    status: 500,
    body: "firestore down",
  }));

  const response = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: expect.stringContaining("500"),
  });
  logs.assertExpectedCalls();
});

it("refuses a second admin operation while Firestore holds the first", async () => {
  const worker = await startWorker();
  const firestore = holdFirestore(worker.backend);

  const first = worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );
  await firestore.reached;

  const second = await worker.retryFailedContent(
    JSON.stringify({ runId: TEST_RUN_ID }),
    serviceRole,
  );
  expect(second.status).toBe(409);
  expect(await second.json()).toEqual({ error: "retry_already_running" });

  firestore.release();
  expect((await first).status).toBe(200);
});

it("keeps the one-time retry token after a failure and consumes it on success", async () => {
  const logs = expectConsole([
    {
      method: "info",
      messageIncludes:
        "[user-data-migration-worker] admin credential verification",
      minCalls: 3,
    },
    {
      method: "error",
      messageIncludes: "[user-data-migration-worker] Admin operation failed",
    },
  ]);
  const worker = await startWorker();
  const retryHeader = { "x-migration-retry-token": RETRY_TOKEN };
  const payload = JSON.stringify({ runId: TEST_RUN_ID, dryRun: true });

  worker.backend.routes.set("https://firestore.googleapis.com/", () => ({
    status: 500,
    body: "firestore down",
  }));
  const failed = await worker.migrateStoredPdfs(payload, retryHeader);
  expect(failed.status).toBe(409);

  worker.backend.routes.delete("https://firestore.googleapis.com/");
  const succeeded = await worker.migrateStoredPdfs(payload, retryHeader);
  expect(succeeded.status).toBe(200);

  const reused = await worker.migrateStoredPdfs(payload, retryHeader);
  expect(reused.status).toBe(401);
  expect(await reused.json()).toEqual({ error: "unauthorized" });
  logs.assertExpectedCalls();
});

it("finishes an admin operation after its HTTP client disconnects", async () => {
  const worker = await startWorker();
  const firestore = holdFirestore(worker.backend);
  const clientAbort = new AbortController();

  const request = worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: false }),
    serviceRole,
    clientAbort.signal,
  );
  await firestore.reached;

  clientAbort.abort();
  await expect(request).rejects.toThrow();

  firestore.release();
  await vi.waitFor(() => {
    expect(
      worker.backend
        .rows("content_entities")
        .some((row) => row.id === PDF_CONTENT_ID),
    ).toBe(true);
  });

  const followUp = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );
  expect(followUp.status).toBe(200);
});

it("answers 409 when the migration run is already held by an active import", async () => {
  const logs = expectConsole([
    {
      method: "error",
      messageIncludes: "[user-data-migration-worker] Admin operation failed",
    },
  ]);
  const worker = await startWorker({
    run: { stage: "v1_tags" },
  });
  const firestore = holdFirestore(worker.backend);

  const started = await worker.startRun(
    JSON.stringify({ runId: TEST_RUN_ID }),
    {
      "x-memex-migration-worker-token": WORKER_TOKEN,
    },
  );
  expect(started.status).toBe(202);
  await firestore.reached;

  const admin = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: TEST_RUN_ID, dryRun: true }),
    serviceRole,
  );
  expect(admin.status).toBe(409);
  expect(await admin.json()).toEqual({
    error: expect.stringContaining("still being processed"),
  });
  logs.assertExpectedCalls();

  worker.backend.routes.set("https://firestore.googleapis.com/", () => ({
    status: 500,
    body: "stop",
  }));
  firestore.release();
  await worker.runner.stop();
});

it("refuses an admin request with a broken body and starts nothing", async () => {
  const worker = await startWorker();

  const response = await worker.retryFailedContent("{", serviceRole);

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_body" });
  expect(worker.backend.requests).toEqual([]);
});

it("goes on after an admin request with a body that is too large", async () => {
  const worker = await startWorker();

  // The worker stops to read, so the caller can lose the connection.
  await worker
    .retryFailedContent(JSON.stringify("x".repeat(20_000)), serviceRole)
    .catch(() => undefined);

  expect(await worker.ping()).toBe(200);
  expect(worker.backend.requests).toEqual([]);
});

it("refuses credentials when the answer about them is lost", async () => {
  const logs = expectConsole([
    {
      method: "info",
      messageIncludes:
        "[user-data-migration-worker] admin credential verification",
    },
  ]);
  const worker = await startWorker({
    api: (_request, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("{", () => response.destroy());
    },
  });

  const response = await worker.retryFailedContent(
    JSON.stringify({ runId: TEST_RUN_ID }),
    { "x-memex-key": "unknown-key" },
  );

  expect(response.status).toBe(401);
  expect(worker.backend.requests).toEqual([]);
  logs.assertExpectedCalls();
});

it("goes on after a client that goes away in the middle of its body", async () => {
  const worker = await startWorker();
  const { port } = new URL(worker.url);

  const client = connect(Number(port), "127.0.0.1");
  client.write(
    [
      "POST /admin/retry-failed-content HTTP/1.1",
      "Host: worker",
      `Authorization: ${serviceRole.authorization}`,
      "Content-Length: 100",
      "",
      '{"runId":',
    ].join("\r\n"),
  );
  // The answer to a later request shows that the worker has the first part.
  await worker.ping();
  client.destroy();
  await new Promise((resolve) => client.once("close", resolve));

  expect(await worker.ping()).toBe(200);
  expect(worker.backend.requests).toEqual([]);
});
