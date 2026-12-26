import { expect, it, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { createOutbox } from "./test-save-outbox";

runOnTestServer();

it("clears the outbox after the caller disconnects with a note receipt", async () => {
  const outbox = createOutbox();
  const app = await setupSharedReadApp({ localArea: outbox.localArea });
  app.storage.saveOutbox = outbox.storage;
  const { saved } = watchCloudCalls(app);
  const caller = new AbortController();
  const { pageInteractions } = (
    app.bgModules as RemoteClient<typeof app.bgModules>
  )({
    signal: caller.signal,
  });
  const url = `https://news.example.com/${crypto.randomUUID()}`;
  const body =
    "<html><head><title>A story</title></head><body><main><p>The text of the story.</p></main></body></html>";
  await answerOutside({
    address: url,
    body,
    isHeld: true,
  });
  const annotationId = crypto.randomUUID();
  const pageId = crypto.randomUUID();
  const polls = app.holdRequests("POST", [
    "get_content_processing_wait_status",
  ]);
  const receipt = await pageInteractions.saveAnnotationWithRelationships({
    annotationId,
    annotationMetadata: {
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Keep this note" }],
          },
        ],
      },
    },
    unsavedReferences: [
      {
        clientReferenceId: pageId,
        entity: {
          id: pageId,
          type: "web",
          url,
          external_id: url,
          title: "A story",
        },
      },
    ],
    relatedContentIds: [pageId],
    isUpdate: false,
    tag_ids: [],
  });
  expect(receipt).toHaveProperty("processingRequestId");
  await vi.waitFor(() => expect(polls).toHaveLength(1));
  expect(await outbox.rows()).toHaveLength(1);
  caller.abort();
  await answerOutside({ address: url, body });
  await vi.waitFor(
    async () => {
      const note = (await saved(app.firstUser.id)).find(
        ({ id }) => id === annotationId,
      );
      expect(JSON.stringify(note?.metadata.content ?? null)).toContain(
        "Keep this note",
      );
    },
    { timeout: 10_000 },
  );
  polls[0]!.release();
  await vi.waitFor(async () => expect(await outbox.rows()).toEqual([]), {
    timeout: 10_000,
  });
}, 30_000);
