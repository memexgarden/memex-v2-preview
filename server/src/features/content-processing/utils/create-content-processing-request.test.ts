import { randomUUID } from "node:crypto";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { ContentProcessingStorage } from "../storage/content-processing-storage";
import {
  createContentProcessingRequest,
  restartFailedContentProcessingRequestById,
} from "./create-content-processing-request";

// Nothing dispatches auto tagging for a selector. A save creates the request
// before it knows the content type, so an open stage would never close.
test("a selector save skips auto tagging when it is created and on each retry", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_processing_requests where user_id = $1",
      [user.id],
    );
  });
  const contentProcessing = new ContentProcessingStorage({
    db: backend.serviceClient,
  });
  const deps = { userId: user.id, storage: { contentProcessing } } as never;
  const selectorId = randomUUID();
  const save = () =>
    createContentProcessingRequest({
      deps,
      payload: { data: { id: selectorId, type: "selector" } },
      retryFailedMatchingPayload: true,
    });
  const readRequests = async () => {
    const { rows } = await backend.db.query(
      `select id, overall_status, fetch_attempts, auto_tagging_status,
              auto_tagging_finished_at is not null as auto_tagging_ended
         from public.content_processing_requests where user_id = $1`,
      [user.id],
    );
    return rows;
  };
  // An open stage in the failed row shows that the retry itself skips it.
  const failFetch = () =>
    backend.db.query(
      `update public.content_processing_requests
          set overall_status = 'failed', fetch_status = 'failed',
              last_error_stage = 'fetch', auto_tagging_status = 'pending',
              auto_tagging_finished_at = null
        where user_id = $1`,
      [user.id],
    );
  const running = (fetchAttempts: number) => [
    {
      id: created.id,
      overall_status: "running",
      fetch_attempts: fetchAttempts,
      auto_tagging_status: "skipped",
      auto_tagging_ended: true,
    },
  ];

  const created = await save();
  expect(await readRequests()).toEqual(running(1));

  await failFetch();
  await expect(save()).resolves.toEqual({ id: created.id, retried: true });
  expect(await readRequests()).toEqual(running(2));

  await failFetch();
  const request = await contentProcessing.loadRequest(created.id);
  await restartFailedContentProcessingRequestById({
    deps,
    request: request!,
    userId: user.id,
  });
  expect(await readRequests()).toEqual(running(3));
});
