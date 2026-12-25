import { createServer, type RequestListener, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { MemexV1MigrationWorkerAdminLogic } from "../logic/memex-v1-migration-worker-admin-logic";
import { MigrationAdminCredentialsStorage } from "../storage/migration-admin-credentials-storage";
import { MigrationWorkerHttpService } from "./migration-worker-http-service";

const SERVICE_ROLE_KEY = "service-role-key";

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real worker server. The Memex API and the import work are doubles. */
async function startWorker({
  api = (_request, response) => response.writeHead(401).end(),
  handleAdminRequest,
}: {
  api?: RequestListener;
  handleAdminRequest?: () => Effect.Effect<never, unknown>;
} = {}) {
  const logger = new MemoryLoggerService();
  const operations: unknown[] = [];
  const run = async (payload: unknown) => void operations.push(payload);
  const adminLogic = new MemexV1MigrationWorkerAdminLogic({
    runner: {
      startRun: () => undefined,
      migrateStoredPdfs: run,
      retryFailedContent: run,
      repairAnnotationImages: run,
      repairMissingAnnotationParents: run,
      runFocusedPendingContent: run,
    } as never,
    credentialsStorage: new MigrationAdminCredentialsStorage({
      environment: { MEMEX_API_URL: await listen(createServer(api)) },
      fetchFn: fetch,
    }),
    environment: { MEMEX_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY },
    logger,
  });
  const url = await listen(
    new MigrationWorkerHttpService({ logger }).createServer(
      handleAdminRequest ?? ((input) => adminLogic.execute(input)),
      (token, payload) => adminLogic.startRun(token, payload),
    ),
  );
  return {
    url,
    errors: () => logger.entries.filter(({ level }) => level === "error"),
    operations,
    ping: async () => (await fetch(`${url}/ping`)).status,
    retryFailedContent: (body: string, headers: Record<string, string>) =>
      fetch(`${url}/admin/retry-failed-content`, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(2_000),
      }),
  };
}

const serviceRole = { authorization: `Bearer ${SERVICE_ROLE_KEY}` };

it("refuses an admin request with a broken body and starts nothing", async () => {
  const worker = await startWorker();

  const response = await worker.retryFailedContent("{", serviceRole);

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_body" });
  expect(worker.operations).toEqual([]);
});

it("goes on after an admin request with a body that is too large", async () => {
  const worker = await startWorker();

  // The worker stops to read, so the caller can lose the connection.
  await worker
    .retryFailedContent(JSON.stringify("x".repeat(20_000)), serviceRole)
    .catch(() => undefined);

  expect(await worker.ping()).toBe(200);
  expect(worker.operations).toEqual([]);
});

it("refuses credentials when the answer about them is lost", async () => {
  const worker = await startWorker({
    api: (_request, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("{", () => response.destroy());
    },
  });

  const response = await worker.retryFailedContent(
    JSON.stringify({ runId: "run-1" }),
    { "x-memex-key": "unknown-key" },
  );

  expect(response.status).toBe(401);
  expect(worker.operations).toEqual([]);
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
  expect(worker.operations).toEqual([]);
});

it.each([
  ["fails", () => Effect.fail(new Error("no storage"))],
  ["throws", () => Effect.die(new Error("no storage"))],
])("answers 500 and reports it when the handler %s", async (_case, handle) => {
  const worker = await startWorker({ handleAdminRequest: handle });

  const response = await worker.retryFailedContent("{}", serviceRole);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "internal_error" });
  expect(worker.errors()).toEqual([
    expect.objectContaining({
      fields: {
        route: "/admin/retry-failed-content",
        error: new Error("no storage"),
      },
    }),
  ]);
  expect(await worker.ping()).toBe(200);
});
