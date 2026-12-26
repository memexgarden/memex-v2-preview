import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { SaveContentBulkImportStorage } from "../storage/save-content-bulk-import-storage";
import { SaveContentBulkImportWorkerLogic } from "./save-content-bulk-import-worker-logic";

/** An import with one item on the test stack. The save service refuses it. */
async function queueRefusedImport() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const parentRequestId = randomUUID();
  const itemRequestId = randomUUID();
  await backend.db.query(
    `insert into public.content_processing_requests
       (id, parent_request_id, source, user_id, original_payload, overall_status)
     values ($1, null, 'save-content-bulk-import', $3, '{"items":[]}', 'running'),
            ($2, $1, 'save-content-bulk-import-item', $3,
             '{"data":{"url":"https://example.com/"}}', 'queued')`,
    [parentRequestId, itemRequestId, user.id],
  );

  const stopPoint = createStopPoint();
  const context = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: async (input, init) => {
      const request = describeRequest(input, init);
      await stopPoint.reach(request);
      const response = await fetch(input, init);
      await stopPoint.reach(`answer to ${request}`);
      return response;
    },
  });
  const logic = new SaveContentBulkImportWorkerLogic({
    concurrency: 1,
    functionDeps: {
      ...context,
      userId: null,
      request: new Request("https://memex.test/bulk-import"),
    } as FunctionHandlerDeps,
    storage: new SaveContentBulkImportStorage({ db: context.db }),
    service: {
      saveItem: () => Effect.fail(new Error("status 403")),
    },
  });
  return {
    /** Stops the worker when the database has done a request with `text`. */
    runUntilDone: (text: string) =>
      stopPoint.runUntil(
        logic.processImport({ parentRequestId, recovery: false }),
        (point) => point.startsWith("answer to") && point.includes(text),
      ),
    async stored() {
      const { rows } = await backend.db.query<{
        item: string;
        import: string;
        result: unknown;
      }>(
        `select item.overall_status as item, parent.overall_status as import,
                parent.result_payload as result
           from public.content_processing_requests item
           join public.content_processing_requests parent
             on parent.id = item.parent_request_id
          where item.id = $1`,
        [itemRequestId],
      );
      return rows[0];
    },
  };
}

it("counts a failed item in its import before the stop is over", async () => {
  const bulkImport = await queueRefusedImport();

  // The request that records the failure of the item.
  await bulkImport.runUntilDone("status 403");

  // The next start lists only imports with an unfinished item, so nothing
  // else would end this one.
  expect(await bulkImport.stored()).toEqual({
    item: "failed",
    import: "completed",
    result: expect.objectContaining({ processedItems: 1, failedItems: 1 }),
  });
});
