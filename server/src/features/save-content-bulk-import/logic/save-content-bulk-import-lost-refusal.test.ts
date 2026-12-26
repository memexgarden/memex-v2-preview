import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createBackendWorkflows } from "../../core/live/workflows";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { createTestBackendServices } from "../../core/tests/test-services";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { SaveContentBulkImportWorkerService } from "../services/save-content-bulk-import-worker-service";
import { SaveContentBulkImportStorage } from "../storage/save-content-bulk-import-storage";
import { SaveContentBulkImportWorkerLogic } from "./save-content-bulk-import-worker-logic";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

/** A save service that loses the text of its first answer, a 503. */
async function startSaveService() {
  const requests: unknown[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    if (requests.length === 1) {
      response.writeHead(503, { "content-length": "100" });
      response.write("restart", () => response.destroy());
      return;
    }
    response.end(JSON.stringify({ ok: true, started: true, failed: false }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void server.close());
  const { port } = server.address() as AddressInfo;
  return { requests, functionUrl: `http://127.0.0.1:${port}/` };
}

it("tries an item again when the text of a refusal is lost", async () => {
  const { db, query } = database;
  const userId = await database.createUser();
  const parentRequestId = randomUUID();
  const itemRequestId = randomUUID();
  await query(
    `insert into public.content_processing_requests
       (id, parent_request_id, source, user_id, original_payload, overall_status)
     values ($1, null, 'save-content-bulk-import', $3, '{"items":[]}', 'running'),
            ($2, $1, 'save-content-bulk-import-item', $3,
             '{"data":{"url":"https://example.com/"}}', 'queued')`,
    [parentRequestId, itemRequestId, userId],
  );
  const context = {
    db,
    services: createTestBackendServices({ db }),
    getServerTimestamp: Date.now,
    storage: createBackendStorage({
      db,
      initDb: () => undefined,
      getServerTimestamp: Date.now,
      ...openObjectStorage({
        publicOrigin: "http://127.0.0.1:54321",
        serviceKey: randomUUID(),
        fetch,
      }),
      xSync: new XSyncStorage({ db, encryptionKey: "" }),
    }),
  } as unknown as Parameters<typeof createBackendWorkflows>[0];
  const { requests, functionUrl } = await startSaveService();
  const logic = new SaveContentBulkImportWorkerLogic({
    concurrency: 1,
    functionDeps: {
      ...context,
      ...createBackendWorkflows(context),
      userId: null,
    } as unknown as FunctionHandlerDeps,
    storage: new SaveContentBulkImportStorage({ db }),
    service: new SaveContentBulkImportWorkerService({
      functionUrl,
      serviceRoleKey: "service-role-key",
      workerServiceToken: "worker-token",
      fetch,
    }),
  });

  const result = await Effect.runPromise(
    logic.processImport({ parentRequestId, recovery: false }),
  );

  expect(result).toEqual({ completed: 1, failed: 0, skipped: 0 });
  expect(requests).toEqual([
    expect.objectContaining({
      processingRequestId: itemRequestId,
      resume: false,
    }),
    expect.objectContaining({
      processingRequestId: itemRequestId,
      resume: true,
    }),
  ]);
  // The save service of this test stores nothing, so the item stays queued.
  expect(
    await query(
      "select overall_status from public.content_processing_requests where id = $1",
      [itemRequestId],
    ),
  ).toEqual([{ overall_status: "queued" }]);
}, 20_000);
