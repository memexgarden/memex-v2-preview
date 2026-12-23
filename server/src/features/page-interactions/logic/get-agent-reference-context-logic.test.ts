import { expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "~/features/auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "~/features/core/handlers/handler-effect";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import {
  getAgentReferenceContext,
  getAgentReferenceContextOptions,
} from "../handlers/get-agent-reference-context";

it("stops reading the stage status when the reader disconnects", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     values ('youtube', $1, $2, $3::jsonb)
     returning id`,
    [
      user.id,
      crypto.randomUUID(),
      JSON.stringify({
        media: [{ type: "video", url: "https://example.com/video.mp4" }],
      }),
    ],
  );
  const contentId = rows[0]!.id;
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [user.id, contentId],
  );
  await backend.db.query(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage, fetch_status, enrichment_status)
     values ($1, $2, '{}', 'enrichment', 'completed', 'running')`,
    [user.id, contentId],
  );

  let statusReads = 0;
  const reader = new AbortController();
  const read = runFunctionHandler({
    handler: getAgentReferenceContext,
    input: { contentIds: [contentId] },
    deps: {
      ...setupDatabaseDeps({
        services: createTestBackendServices(),
        fetch: (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes("/rpc/get_content_processing_wait_status")) {
            statusReads += 1;
          }
          return fetch(input, init);
        },
      }),
      request: new Request(backend.stack.apiUrl, {
        method: "POST",
        signal: reader.signal,
      }),
      userId: user.id,
      getApiUrl: () => backend.stack.apiUrl,
    },
    options: getAgentReferenceContextOptions,
  });
  read.catch(() => undefined);
  await vi.waitFor(() => expect(statusReads).toBeGreaterThanOrEqual(2), {
    timeout: 20_000,
  });

  reader.abort();
  await expect(read).rejects.toMatchObject({ name: "RequestCancelledError" });
  const readsAtDisconnect = statusReads;
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  expect(statusReads).toBe(readsAtDisconnect);
}, 60_000);
