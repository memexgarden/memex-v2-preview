import { randomUUID } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  installExpectedConsoleCallTracker,
  type ExpectedConsoleCall,
} from "@app/common/features/core/utils/expected-console";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createUserDataMigrationRunner } from "../../background-workers/workers/runners/user-data-migration";
import {
  createMigrationRecoveryLogic,
  createMigrationWorkerAdmin,
} from "../../core/live/create-migration-worker-admin";
import { createTestBackend } from "../../core/tests/api";
import { createTestWorkOwnership } from "../../core/tests/test-work-ownership";
import {
  createTestMigration,
  stopTestMigrationWorker,
} from "../utils/test-migration-worker";

const realFetch = globalThis.fetch;
const EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
const CREATED_AT = 1_700_000_000_000;
const RETRY_TOKEN = ["retry", "token"].join("-");
const WORKER_TOKEN = ["worker", "token"].join("-");

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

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

function toRequestUrl(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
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
    if (toRequestUrl(input).startsWith("https://firestore.googleapis.com/")) {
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
  stage = "paused",
  pageUrl,
}: {
  api?: RequestListener;
  stage?: string;
  pageUrl?: string;
} = {}) {
  const stackBackend = await createTestBackend();
  onTestFinished(() => stackBackend.close());
  const { db, stack } = stackBackend;
  const user = await stackBackend.createUser();
  const runId = randomUUID();
  const legacyUid = randomUUID();
  await db.query(
    `insert into public.user_data_migration_runs
       (id, legacy_firebase_uid, destination_user_id, stage)
     values ($1, $2, $3, $4)`,
    [runId, legacyUid, user.id, stage],
  );

  const migration = createTestMigration();
  const { backend, workerOptions } = migration;
  pointBackendCodeAtNamespace(stackBackend);
  const envOverrides: Record<string, string> = {
    V1_FIREBASE_SERVICE_ACCOUNT_JSON: workerOptions.serviceAccountJson,
    V1_FIREBASE_API_KEY: workerOptions.v1FirebaseApiKey,
    V1_PDF_STORAGE_WORKER_URL: workerOptions.v1PdfStorageWorkerUrl,
    MIGRATION_RETRY_TOKEN: RETRY_TOKEN,
    MIGRATION_WORKER_TOKEN: WORKER_TOKEN,
  };
  const previousEnv = new Map(
    Object.keys(envOverrides).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, envOverrides);
  onTestFinished(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const vector = JSON.stringify({
    data: [{ index: 0, embedding: Array.from({ length: 1536 }, () => 0.1) }],
    model: "google/gemini-embedding-2",
    usage: { prompt_tokens: 1, total_tokens: 1 },
  });
  const existingRoutes = [...backend.routes];
  backend.routes.clear();
  backend.routes.set(EMBEDDINGS_URL, () => ({ body: vector }));
  for (const [prefix, route] of existingRoutes)
    backend.routes.set(prefix, route);
  for (const origin of ["https://example.com/", "https://www.example.com/"])
    backend.routes.set(origin, () => ({ status: 404 }));

  if (pageUrl) {
    backend.documents.clear();
    backend.addDocument("personalContentMetadata", legacyUid, {
      canonicalUrl: pageUrl,
      title: "Memex",
      createdWhen: CREATED_AT,
    });
    backend.addDocument("personalContentLocator", `locator-${legacyUid}`, {
      personalContentMetadata: legacyUid,
      location: pageUrl,
      primary: true,
      locationType: "remote",
      locationScheme: "normalized-url-v1",
    });
    onTestFinished(async () => {
      await db.query(
        "delete from public.content_entities where metadata->>'url' = $1",
        [pageUrl],
      );
    });
  }

  const apiUrl = api ? await listen(createServer(api)) : undefined;
  const requests: string[] = [];
  backend.transport = (input, init) => {
    const requestUrl = toRequestUrl(input);
    if (
      apiUrl &&
      requestUrl.includes("/rest/rpc/get_migration_processing_summary")
    ) {
      return realFetch(
        new URL("/api/v1/rest/rpc/get_migration_processing_summary", apiUrl),
        init,
      );
    }
    requests.push(requestUrl);
    const isStack = [stack.apiUrl, stack.qdrantUrl].some((origin) =>
      requestUrl.startsWith(origin),
    );
    return (isStack ? realFetch : backend.fetch)(input, init);
  };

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
  const serviceRole = { authorization: `Bearer ${stack.serviceRoleKey}` };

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
    stackBackend,
    db,
    user,
    runId,
    serviceRole,
    requests,
    runner,
    url,
    ping: async () => (await realFetch(`${url}/ping`)).status,
    post,
    migrateStoredPdfs: (
      body: string,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ) => post("/admin/migrate-stored-pdfs", body, headers, signal),
    processFocusedPendingContent: (
      body: string,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ) => post("/admin/process-focused-pending-content", body, headers, signal),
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
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    runId: worker.runId,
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
    if (toRequestUrl(input).includes("user_data_migration_runs")) {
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
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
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
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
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
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
  );
  await firestore.reached;

  const second = await worker.retryFailedContent(
    JSON.stringify({ runId: worker.runId }),
    worker.serviceRole,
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
  const payload = JSON.stringify({ runId: worker.runId, dryRun: true });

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
  const pageUrl = `https://example.com/${randomUUID()}/disconnect`;
  const worker = await startWorker({ pageUrl });
  const firestore = holdFirestore(worker.backend);
  const clientAbort = new AbortController();

  const request = worker.processFocusedPendingContent(
    JSON.stringify({ runId: worker.runId, limit: 1 }),
    worker.serviceRole,
    clientAbort.signal,
  );
  await firestore.reached;

  clientAbort.abort();
  await expect(request).rejects.toThrow();

  firestore.release();
  const persisted = await worker.stackBackend.waitFor(
    async () => {
      const { rows } = await worker.db.query<{
        content_entity_id: string | null;
        overall_status: string;
        migration_completed_at: string | null;
      }>(
        `select content_entity_id, overall_status, migration_completed_at
             from public.content_processing_requests
            where migration_run_id = $1
              and migration_item_kind = 'content'
              and overall_status = 'completed'
              and migration_completed_at is not null`,
        [worker.runId],
      );
      return rows[0] ?? null;
    },
    {
      description: "completed migration request after client disconnect",
      timeoutMs: 30_000,
    },
  );
  expect(persisted.content_entity_id).toBeTruthy();

  const { rows: libraryRows } = await worker.db.query<{
    content_id: string;
    url: string;
  }>(
    `select uce.content_id, ce.metadata->>'url' as url
         from public.user_content_entities uce
         join public.content_entities ce on ce.id = uce.content_id
        where uce.user_id = $1 and ce.id = $2`,
    [worker.user.id, persisted.content_entity_id],
  );
  expect(libraryRows).toEqual([
    { content_id: persisted.content_entity_id, url: pageUrl },
  ]);

  const followUp = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
  );
  expect(followUp.status).toBe(200);
}, 60_000);

it("answers 409 when the migration run is already held by an active import", async () => {
  const logs = expectConsole([
    {
      method: "error",
      messageIncludes: "[user-data-migration-worker] Admin operation failed",
    },
  ]);
  const worker = await startWorker({ stage: "v1_tags" });
  const firestore = holdFirestore(worker.backend);

  const started = await worker.startRun(
    JSON.stringify({ runId: worker.runId }),
    {
      "x-memex-migration-worker-token": WORKER_TOKEN,
    },
  );
  expect(started.status).toBe(202);
  await firestore.reached;

  const admin = await worker.migrateStoredPdfs(
    JSON.stringify({ runId: worker.runId, dryRun: true }),
    worker.serviceRole,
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

  const response = await worker.retryFailedContent("{", worker.serviceRole);

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_body" });
  expect(worker.requests).toEqual([]);
});

it("goes on after an admin request with a body that is too large", async () => {
  const worker = await startWorker();

  // The worker stops to read, so the caller can lose the connection.
  await worker
    .retryFailedContent(JSON.stringify("x".repeat(20_000)), worker.serviceRole)
    .catch(() => undefined);

  expect(await worker.ping()).toBe(200);
  expect(worker.requests).toEqual([]);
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
    JSON.stringify({ runId: worker.runId }),
    { "x-memex-key": "unknown-key" },
  );

  expect(response.status).toBe(401);
  expect(worker.requests).toEqual([]);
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
      `Authorization: ${worker.serviceRole.authorization}`,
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
  expect(worker.requests).toEqual([]);
});
