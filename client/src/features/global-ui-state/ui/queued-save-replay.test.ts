import { expect, it } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  answerOutside,
  buildSavedPage,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const DRAFTS = "memex-unsaved-annotation-saves-v1";
const unreachable = () => new TypeError("Failed to fetch");

/** An open web page whose saves do not reach the server until `reconnect`. */
async function setup() {
  // Node has no IndexedDB, so the real outbox runs in a browser page.
  const outbox = createOutbox();
  const app = await setupSharedReadApp({ localArea: outbox.localArea });
  app.storage.saveOutbox = outbox.storage;
  const { globalLogic, modules, firstUser } = app;
  const server = watchCloudCalls(app);
  const errors: unknown[] = [];
  modules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") errors.push(event.error);
  });
  await globalLogic.refreshGlobalState();
  await modules.pageInteractions.refreshForCurrentUser();
  return {
    globalLogic,
    errors,
    seedPage: () => seedOwnNote(app),
    requests: server.holdEach("save-content-entity"),
    stored: () => server.saved(firstUser.id),
    queue: outbox.rows,
    drafts: async () =>
      JSON.parse((await outbox.localEntry(DRAFTS)) ?? "{}").entries ?? [],
    reconnect: () => window.dispatchEvent(new window.Event("online")),
  };
}

it("replaces the failed link when the reconnect saves it", async () => {
  const app = await setup();
  const { globalLogic, requests } = app;
  const url = `https://example.com/articles/${crypto.randomUUID()}`;
  await answerOutside({
    address: url,
    body: "<html><head><title>Saved later</title></head><body><main><p>Page body</p></main></body></html>",
  });
  const swaps: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "dashboardUrlImportPendingSwapped") swaps.push(event);
  });
  const importing = globalLogic.importDashboardUrls({ urls: [url] });
  const refused = expect(importing).rejects.toThrow("Failed to fetch");
  (await requests.next()).fail(unreachable());
  await refused;
  const failed = Object.entries(globalLogic.state.pendingSearchEntries);
  expect(failed).toEqual([
    [expect.any(String), expect.objectContaining({ url, loadState: "error" })],
  ]);
  expect(await app.stored()).toEqual([]);

  app.reconnect();
  (await requests.next(1)).release();

  await expect
    .poll(() => globalLogic.state.pendingSearchEntries, { timeout: 15_000 })
    .toEqual({});
  const stored = await app.stored();
  expect(stored).toMatchObject([{ type: "web", metadata: { url } }]);
  expect(swaps).toEqual([
    expect.objectContaining({
      pendingId: failed[0][0],
      entity: expect.objectContaining({ id: stored[0].id }),
    }),
  ]);
  await expect.poll(app.queue).toEqual([]);
  expect(requests.requests).toHaveLength(2);
}, 40_000);

it("reports no failure when the reconnect saves the note during a retry", async () => {
  const app = await setup();
  const { globalLogic, requests } = app;
  const { page, externalId } = await app.seedPage();
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  const noteId = crypto.randomUUID();
  const note = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Kept text" }] },
    ],
  };
  const saving = globalLogic.saveNoteToPage(note, page, noteId);
  (await requests.next()).fail(unreachable());
  await saving;
  expect(await app.drafts()).toMatchObject([{ annotationId: noteId }]);
  expect(await app.queue()).toHaveLength(1);
  app.errors.length = 0;

  app.reconnect();
  const replayed = await requests.next(1);
  const retry = globalLogic.retryUnsavedAnnotationSaves();
  await expect
    .poll(async () => (await navigator.locks.query()).pending)
    .toEqual([
      expect.objectContaining({ name: expect.stringContaining(noteId) }),
    ]);
  replayed.release();

  expect(await retry).toEqual({ succeeded: [], failed: [] });
  expect(app.errors).toEqual([]);
  expect(await app.drafts()).toEqual([]);
  expect((await app.stored()).filter(({ id }) => id === noteId)).toHaveLength(
    1,
  );
  expect(requests.requests).toHaveLength(2);
}, 40_000);
