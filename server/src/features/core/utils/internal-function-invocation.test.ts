/**
 * The records of an internal call that failed. Logic, Storage and the database
 * are real. The only double is the Service that calls the functions process.
 */
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../handlers/types";
import { setupDatabaseDeps } from "../live/setup-deps";
import { createTestBackend } from "../tests/api";
import { holdRequests } from "../tests/held-request";
import { createTestBackendServices } from "../tests/test-services";
import { triggerIndexContentBestEffort } from "./internal-function-invocation";

const post = loadFacebookTomBilyeuPostFixture();

test("a failed indexing call ends only after its failure is recorded", async () => {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const failureMessage = `The functions process is away (${user.id})`;
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.user_failed_url_inbox where failure_message = $1",
      [failureMessage],
    );
    await backend.close();
  });
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('facebook', $1, $2::jsonb) returning id`,
    [
      user.id,
      JSON.stringify({
        text: post.expected.text,
        post_id: post.expected.postId,
        author_id: post.expected.authorId,
        author_handle: post.expected.authorHandle,
      }),
    ],
  );
  const contentId = content.rows[0]!.id;
  const request = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage,
        overall_status, fetch_status, enrichment_status)
     values ($1, $2, '{}', 'indexing', 'running', 'completed', 'completed')
     returning id`,
    [user.id, contentId],
  );
  const requestId = request.rows[0]!.id;
  const readFailures = async () => {
    const { rows } = await backend.db.query(
      `select r.overall_status, r.indexing_status, r.last_error_message,
              i.failure_code
       from public.content_processing_requests r
       left join public.user_failed_url_inbox i on i.failure_message = $2
       where r.id = $1`,
      [requestId, failureMessage],
    );
    return rows;
  };

  const inboxWrite = holdRequests(
    ({ url, method }) =>
      method !== "GET" && url.includes("/user_failed_url_inbox"),
  );
  const logger = new MemoryLoggerService();
  const services = { ...createTestBackendServices(), logger };
  services.cloudFunctions = {
    invoke: () => Effect.fail(new Error(failureMessage)),
  } as unknown as typeof services.cloudFunctions;
  const deps = {
    ...setupDatabaseDeps({ services, fetch: inboxWrite.fetch }),
    userId: user.id,
  } as FunctionHandlerDeps;
  let isDone = false;

  // An orderly stop of the process waits for this promise.
  const call = triggerIndexContentBestEffort(
    deps,
    { entity_id: contentId, processing_request_id: requestId },
    "test",
  ).then(() => {
    isDone = true;
  });
  await inboxWrite.reached;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(isDone).toBe(false);
  inboxWrite.release();
  await call;

  expect(await readFailures()).toEqual([
    {
      overall_status: "failed",
      indexing_status: "failed",
      last_error_message: failureMessage,
      failure_code: "index-content-trigger-failed",
    },
  ]);
}, 60_000);
