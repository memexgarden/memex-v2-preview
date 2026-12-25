import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

const SAVED_COUNT = 1_050;

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const parentRequestId = randomUUID();
  await backend.db.query(
    `insert into public.content_processing_requests
       (id, source, user_id, original_payload)
     values ($1, 'save-content-bulk-import', $2, '{"items":[]}')`,
    [parentRequestId, user.id],
  );
  const addItems = (count: number, fetchStatus: string) =>
    backend.db.query(
      `insert into public.content_processing_requests
         (parent_request_id, source, user_id, original_payload, fetch_status)
       select $1, 'save-content-bulk-import-item', $2,
              jsonb_build_object('data', jsonb_build_object(
                'url', 'https://example.com/' || $4 || '/' || item)), $4
         from generate_series(1, $3::int) item`,
      [parentRequestId, user.id, count, fetchStatus],
    );
  await addItems(SAVED_COUNT, "completed");
  await addItems(1, "running");

  const refreshParent = (
    options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
  ) => {
    const deps = {
      ...setupDatabaseDeps({
        services: createTestBackendServices(),
        fetch: options.fetch,
      }),
      userId: null,
      request: new Request("https://memex.test/bulk-import"),
    } as FunctionHandlerDeps;
    return runBoundaryEffect(
      deps.pageInteractionsRuntimeWorkflow.refreshSaveContentBulkImportParent({
        deps,
        parentRequestId,
      }),
      { signal: options.signal },
    );
  };
  return { backend, parentRequestId, refreshParent };
}

it("does not end an import of more than 1,000 items while one waits", async () => {
  const { backend, parentRequestId, refreshParent } = await setup();
  const refresh = async () => {
    await refreshParent();
    const { rows } = await backend.db.query(
      `select overall_status as status, result_payload as result
         from public.content_processing_requests where id = $1`,
      [parentRequestId],
    );
    return rows[0];
  };

  expect(await refresh()).toEqual({
    status: "running",
    result: expect.objectContaining({
      totalItems: SAVED_COUNT + 1,
      processedItems: SAVED_COUNT,
      pendingItems: 1,
    }),
  });

  await backend.db.query(
    `update public.content_processing_requests set fetch_status = 'completed'
      where parent_request_id = $1 and fetch_status = 'running'`,
    [parentRequestId],
  );
  expect(await refresh()).toEqual({
    status: "completed",
    result: expect.objectContaining({
      processedItems: SAVED_COUNT + 1,
      pendingItems: 0,
    }),
  });
}, 60_000);

it("a stopped refresh sends no further page of the items", async () => {
  const { refreshParent } = await setup();
  const stop = new AbortController();
  const pages: string[] = [];

  await expect(
    refreshParent({
      signal: stop.signal,
      fetch: async (input, init) => {
        const { searchParams } = new URL(
          input instanceof Request ? input.url : input,
        );
        const isPage = searchParams.has("parent_request_id");
        if (isPage) pages.push(searchParams.toString());
        const response = await fetch(input, init);
        // The first page has arrived, so only the stop can prevent the next.
        if (isPage) stop.abort();
        return response;
      },
    }),
  ).rejects.toThrow("Request cancelled");
  // Time in which a read that outlives the stop asks for its next page.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(pages).toHaveLength(1);
}, 60_000);
