/**
 * Bulk imports that cannot be queued, on the isolated backend. The doubles are
 * the connection, which loses single requests, and the services outside.
 */
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { TestSaveContentBulkImportRunnerService } from "../services/test-save-content-bulk-import-runner-service";
import { saveContentBatch } from "./save-content-entity-logic";

const LOST = "The connection is lost";
const isInsert = (request: string) =>
  /^POST \S+\/content_processing_requests\b/.test(request);
const isUpdate = (request: string) =>
  request.includes("/rpc/memex_update_content_processing_request") ||
  /^PATCH \S+\/content_processing_requests\b/.test(request);

/** Starts an import of six pages, and loses the requests that `isLost` names. */
async function startImport(
  isLost: (request: string, counts: { inserts: number }) => boolean,
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const runner = new TestSaveContentBulkImportRunnerService();
  const reports: { error: unknown; context?: string }[] = [];
  const services = createTestBackendServices({
    overrides: { saveContentBulkImportRunner: runner },
  });
  const counts = { inserts: 0 };
  const deps = {
    ...setupDatabaseDeps({
      services: {
        ...services,
        backendSentry: {
          ...services.backendSentry,
          captureException: (error: unknown, report?: { context?: string }) => {
            reports.push({ error, context: report?.context });
          },
        } as typeof services.backendSentry,
      },
      fetch: async (input, init) => {
        const request = describeRequest(input, init);
        if (isInsert(request)) counts.inserts += 1;
        if (isLost(request, counts)) throw new TypeError(LOST);
        return fetch(input, init);
      },
    }),
    userId: user.id,
  } as FunctionHandlerDeps;

  const result = saveContentBatch({
    payload: {
      items: Array.from({ length: 6 }, (_, index) => ({
        data: { url: `https://example.org/${index}` },
      })),
    },
    deps,
  });
  await expect(result).rejects.toMatchObject({
    message: expect.stringContaining(LOST),
  });

  const { rows } = await backend.db.query<{
    isItem: boolean;
    status: string;
    fetch: string;
    error: string | null;
  }>(
    `select parent_request_id is not null as "isItem",
            overall_status as status, fetch_status as fetch,
            last_error_message as error
       from public.content_processing_requests where user_id = $1`,
    [user.id],
  );
  return {
    triggers: runner.triggers,
    reports,
    imports: rows.filter((row) => !row.isItem),
    items: rows.filter((row) => row.isItem),
  };
}

const failed = {
  status: "failed",
  fetch: "failed",
  error: expect.stringContaining(LOST),
};

test("an import ends as failed with its queued items when an item cannot be queued", async () => {
  // The first insert is the import.
  const { imports, items, triggers } = await startImport(
    (request, { inserts }) => isInsert(request) && inserts === 4,
  );

  expect(imports).toEqual([{ isItem: false, ...failed }]);
  expect(items.length).toBeGreaterThan(0);
  expect(items).toEqual(items.map(() => ({ isItem: true, ...failed })));
  expect(triggers).toEqual([]);
}, 60_000);

test("an import ends as failed with its items when they cannot be counted", async () => {
  const { imports, items, triggers } = await startImport((request) =>
    request.includes('"queuedItems":6'),
  );

  expect(imports).toEqual([{ isItem: false, ...failed }]);
  expect(items).toEqual(
    Array.from({ length: 6 }, () => ({ isItem: true, ...failed })),
  );
  expect(triggers).toEqual([]);
}, 60_000);

test("an import reports a failure that it cannot store", async () => {
  const { reports, triggers } = await startImport(
    (request, { inserts }) =>
      isUpdate(request) || (isInsert(request) && inserts === 4),
  );

  expect(reports).toContainEqual({
    error: expect.objectContaining({ message: expect.stringContaining(LOST) }),
    context: "save-content-bulk-import:record-failure",
  });
  expect(triggers).toEqual([]);
}, 60_000);
