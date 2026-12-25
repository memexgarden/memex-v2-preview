import { expect, it, vi } from "vitest";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { openSidebarView } from "./test-fixtures/mobile-sidebar-page-harness";

runOnTestServer();

const PAGE_HTML =
  "<html><head><title>A story</title></head><body><main><p>The text of the story.</p></main></body></html>";

/** An unsaved page next to the sidebar, with the real server and database. */
async function openUnsavedPage() {
  const shared = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const { refuseText, saved } = watchCloudCalls(shared);
  const { app } = await openSidebarView(shared);
  const { globalLogic, firstUser } = shared;
  const url = `https://news.example.com/${crypto.randomUUID()}`;
  await answerOutside({ address: url, body: PAGE_HTML });
  app.openPage({ url, documentKey: "document-1" });
  await vi.waitFor(
    () => expect(globalLogic.state.pageReadyForStorageOps).toBe(true),
    { timeout: 10_000 },
  );
  const pageId = globalLogic.state.currentContentEntity!;
  const noteId = (await app.callFromPage(
    "pageInteractions",
    "generateContentId",
  )) as string;
  return {
    refuseText,
    holdPage: () =>
      answerOutside({ address: url, body: PAGE_HTML, isHeld: true }),
    releasePage: () => answerOutside({ address: url, body: PAGE_HTML }),
    save: (text: string) =>
      app.callFromPage("pageInteractions", "saveAnnotationWithRelationships", {
        annotationId: noteId,
        annotationMetadata: {
          content: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          },
        },
        unsavedReferences: [
          {
            clientReferenceId: pageId,
            entity: { id: pageId, type: "web", title: "A story" },
          },
        ],
        relatedContentIds: [pageId],
      }),
    storedNote: async () =>
      JSON.stringify(
        (await saved(firstUser.id)).find(({ id }) => id === noteId)?.metadata
          .content ?? null,
      ),
  };
}

it("answers the page when the server has stored its note", async () => {
  const page = await openUnsavedPage();
  // The server reads the page before it stores the note.
  await page.holdPage();
  const answer = vi.fn();
  const save = page.save("My own text").then(answer);

  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect(answer).not.toHaveBeenCalled();
  expect(await page.storedNote()).toBe("null");

  await page.releasePage();
  await save;
  expect(await page.storedNote()).toContain("My own text");
}, 30_000);

it("tells the page that its note was not stored, and takes the note again", async () => {
  const page = await openUnsavedPage();
  const accept = await page.refuseText("My own text");

  await expect(page.save("My own text")).rejects.toThrow();
  expect(await page.storedNote()).toBe("null");

  await accept();
  await page.save("My own text");
  expect(await page.storedNote()).toContain("My own text");
}, 30_000);
