import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UnsavedAnnotationSavesStorage } from "./annotation-save-types";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const FAILED =
  "There was an issue saving your note. We saved it to local storage so you can retry";

const buildNote = (text: string, highlightId?: string) => ({
  type: "doc",
  content: [
    ...(highlightId
      ? [{ type: "memex-reference", attrs: { contentId: highlightId } }]
      : []),
    { type: "paragraph", content: [{ type: "text", text }] },
  ],
});

async function setup(
  options?: Pick<
    NonNullable<Parameters<typeof setupSharedReadApp>[0]>,
    "rpcTransport"
  >,
) {
  const app = await setupSharedReadApp(options);
  const { globalLogic, sql, firstUser, uiServices } = app;
  const server = watchCloudCalls(app);
  const { page, externalId } = await seedOwnNote(app);
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const url = `https://example.com/${crypto.randomUUID()}`;
  const newPage = {
    ...buildPageEntity(crypto.randomUUID(), { external_id: url }),
    url,
    html: "<html><body><p>A page about slow thinking</p></body></html>",
    unsaved: true,
  } as ContentEntity;
  const highlight = {
    id: crypto.randomUUID(),
    type: "selector",
    selector_type: "text_selector",
    target_id: page,
    quote: "slow thinking",
    unsaved: false,
  } as unknown as ContentEntity;
  globalLogic.addContentEntitiesToCache([
    {
      ...buildPageEntity(page, { external_id: externalId }),
      unsaved: false,
    } as ContentEntity,
    newPage,
    highlight,
  ]);
  const noteId = crypto.randomUUID();
  const holdsTab = vi.spyOn(
    uiServices.globalUIBrowser,
    "addBeforeUnloadListener",
  );
  const freesTab = vi.spyOn(
    uiServices.globalUIBrowser,
    "removeBeforeUnloadListener",
  );
  return {
    holdNext: app.holdNext,
    server,
    messages,
    highlight,
    page,
    newPage,
    noteId,
    globalLogic,
    save: (text: string, target: string, highlightId?: string) =>
      globalLogic.saveNoteToPage(buildNote(text, highlightId), target, noteId),
    isTabHeld: () => holdsTab.mock.calls.length > freesTab.mock.calls.length,
    refuse: server.refuseText,
    storedNote: async () =>
      JSON.stringify(
        (await server.saved(firstUser.id)).find(({ id }) => id === noteId)
          ?.metadata.content ?? null,
      ),
    /** The state of the page read and the write of each save on the server. */
    saveStages: async () => {
      const { rows } = await sql.query<{ fetch_status: string }>(
        "select fetch_status from public.content_processing_requests where user_id = $1",
        [firstUser.id],
      );
      return rows.map(({ fetch_status }) => fetch_status);
    },
    drafts: async () => {
      const stored =
        (await app.bgModules.globalUI.getUnsavedAnnotationSaves()) as UnsavedAnnotationSavesStorage | null;
      return (stored?.entries ?? []).map((entry) =>
        JSON.stringify(entry.noteEntity.content),
      );
    },
  };
}

it("keeps the text and shows a message when a note with a highlight is not stored", async () => {
  const app = await setup();
  await app.refuse("Lost text");

  await app.save("Lost text", app.page, app.highlight.id);

  expect(app.messages).toEqual([FAILED]);
  expect(await app.drafts()).toEqual([expect.stringContaining("Lost text")]);
  expect(app.globalLogic.state.contentEntities[app.noteId]).toMatchObject({
    localSaveFailed: true,
  });
}, 30_000);

it("keeps the text and shows a message when a note on a new page is not stored", async () => {
  const app = await setup();
  await app.refuse("Lost text");

  await app.save("Lost text", app.newPage.id);

  await expect.poll(() => app.messages, { timeout: 15_000 }).toEqual([FAILED]);
  expect(await app.drafts()).toEqual([expect.stringContaining("Lost text")]);
}, 30_000);

it("frees the editor and the tab during a slow save and stores the last edit", async () => {
  const app = await setup();
  const first = app.server.holdRequest("save-content-entity");

  await app.save("First text", app.newPage.id);
  await app.save("Second text", app.newPage.id);

  expect(app.isTabHeld()).toBe(false);
  expect(await app.drafts()).toEqual([expect.stringContaining("Second text")]);
  expect(await app.storedNote()).toBe("null");

  first.release();
  await expect
    .poll(app.storedNote, { timeout: 20_000 })
    .toContain("Second text");
  await expect.poll(app.drafts).toEqual([]);
  expect(app.messages).toEqual([]);
}, 40_000);

it("waits for a slow save longer than one request may take, also when the extension connection breaks", async () => {
  const requestLimit = 1_000;
  const { connections } = installFakeChromeRuntime();
  let showError = (_message: string) => {};
  // The options of the sidebar in a web page, with a shorter limit.
  const rpcTransport = new WebExtensionRpcTransport({
    defaultTimeoutMs: requestLimit,
    enableFatalRuntimeChannelCircuitBreaker: true,
    onError: (error) => showError((error as Error).message),
  });
  // The background has its own end, which shows no message in the page.
  const background = new WebExtensionRpcTransport({});
  rpcTransport.register = (...module) => background.register(...module);
  const app = await setup({ rpcTransport });
  showError = (message) => app.messages.push(message);
  // The server reads the page before it stores the note.
  const address = app.newPage.url as string;
  const body = "<html><body><p>A page about slow thinking</p></body></html>";
  await answerOutside({ address, body, isHeld: true });
  const statusRead = app.holdNext("get_content_processing_wait_status");

  await app.save("Slow text", app.newPage.id);
  await statusRead.reached;
  const open = connections.filter(
    ({ requests, isClosed }) =>
      !isClosed() &&
      (requests[0] as { methodName: string }).methodName ===
        "getContentProcessingJobStatus",
  );
  expect(open).toHaveLength(1);
  open[0].closeFromServer("The message port closed before a response");
  statusRead.release();
  await new Promise((resolve) => setTimeout(resolve, 3 * requestLimit));

  // The note and its page.
  expect(await app.saveStages()).toEqual(["running", "running"]);
  expect(await app.storedNote()).toBe("null");
  expect(app.messages).toEqual([]);
  expect(await app.drafts()).toEqual([expect.stringContaining("Slow text")]);

  await answerOutside({ address, body });
  await expect.poll(app.drafts, { timeout: 15_000 }).toEqual([]);
  expect(app.messages).toEqual([]);
  expect(await app.storedNote()).toContain("Slow text");
  expect(app.globalLogic.state.contentEntities[app.noteId]).not.toHaveProperty(
    "localSaveFailed",
  );
}, 40_000);
