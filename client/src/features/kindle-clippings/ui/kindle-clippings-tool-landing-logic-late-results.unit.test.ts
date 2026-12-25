import { expect, it, onTestFinished, vi } from "vitest";
import type { EnrichKindleClippingsBooksInput } from "@app/common/features/kindle-clippings/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { KindleClippingsToolBackgroundLogic } from "../logic/kindle-clippings-tool-background-logic";
import { openKindleClippingsStorage } from "../storage/test-kindle-clippings-storage";
import { KindleClippingsToolLandingLogic } from "./kindle-clippings-tool-landing-logic";
import {
  ATOMIC_KEY,
  CLIPPINGS_TEXT,
  deferred,
  enrichedMetadata,
  settled,
  THINKING_KEY,
} from "./test-kindle-clippings-tool-landing-logic";
import { createWebsiteKindleClippingsToolLandingLogicDependencies } from "./website-tool-landing-dependencies";

const SEPARATOR = "==========\n";
const ATOMIC_TEXT = CLIPPINGS_TEXT.split(SEPARATOR)[2] + SEPARATOR;

/**
 * The tool with the real background and the browser storage. Only the book
 * search of the server is a double. The test answers each search.
 */
async function setup() {
  const app = await setupSharedReadApp();
  const clippings = await openKindleClippingsStorage();
  onTestFinished(() => clippings.close());
  const searches = holdCloudCalls<Required<EnrichKindleClippingsBooksInput>>(
    app.cloud,
    "enrich-kindle-clippings-books",
  );

  const transport = new DirectRpcTransport();
  const background = new KindleClippingsToolBackgroundLogic({
    webExtAPIs: app.webExtAPIs,
    services: app.services,
    storage: app.storage,
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
    kindleClippingsStorage: clippings.storage,
  });
  const stopServer = createRpcServer(transport, {
    kindleClippingsTool: background,
  });
  onTestFinished(async () => {
    await background.cleanup();
    stopServer();
    transport.destroy();
  });
  const { kindleClippingsTool } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);

  const openedUrls: string[] = [];
  const createLogic = () => {
    const logic = new KindleClippingsToolLandingLogic({
      bgModules: app.bgModules,
      services: app.uiServices,
      initialInputs: {
        ...createWebsiteKindleClippingsToolLandingLogicDependencies({
          kindleImport: app.bgModules.kindleImport,
          imageSupport: app.bgModules.imageSupport,
          persistence: kindleClippingsTool,
          uiCapabilities: createAppUICapabilities(),
          browserFile: app.uiServices.browserFile,
        }),
        redirectTo: (url) => openedUrls.push(url),
      },
    });
    onTestFinished(() => logic.cleanup());
    return logic;
  };
  const logic = createLogic();
  await logic.initialize();
  const answerSearch = async (index: number) => {
    const { input, reply } = await searches.next(index);
    reply.resolve({ books: enrichedMetadata(input) });
    await settled();
  };
  const savedImport = async () =>
    (await clippings.rows()).find((row) => row.id === "last-import");
  return {
    logic,
    createLogic,
    upgradeDatabase: clippings.upgradeDatabase,
    fillLocalStorage: clippings.fillLocalStorage,
    openedUrls,
    capturedErrors: app.capturedErrors,
    searches,
    answerSearch,
    savedImport,

    bookKeys: () => logic.state.books.map((book) => book.clientBookKey),
  };
}

function textFile(name: string, text: Promise<string>): File {
  const file = new File([], name, { type: "text/plain" });
  return Object.assign(file, { text: () => text });
}

it("keeps the newer import when the book search of an older import ends late", async () => {
  const { logic, searches, answerSearch, savedImport, bookKeys } =
    await setup();
  const olderImport = logic.processText(CLIPPINGS_TEXT);
  await searches.next(0);
  const newerImport = logic.processText(ATOMIC_TEXT);
  await answerSearch(1);
  await newerImport;

  await answerSearch(0);
  await olderImport;

  expect(bookKeys()).toEqual([ATOMIC_KEY]);
  expect(await savedImport()).toMatchObject({ sourceText: ATOMIC_TEXT });
}, 60000);

it("does not save an import again after the user starts over", async () => {
  const { logic, searches, answerSearch, savedImport } = await setup();
  const firstImport = logic.processText(ATOMIC_TEXT);
  await answerSearch(0);
  await firstImport;
  expect(await savedImport()).toMatchObject({ sourceText: ATOMIC_TEXT });
  const oldImport = logic.processText(CLIPPINGS_TEXT);
  await searches.next(1);

  logic.onNewClick();
  await answerSearch(1);
  await oldImport;

  await vi.waitFor(async () => expect(await savedImport()).toBeUndefined());
  expect(logic.state).toMatchObject({
    status: "pristine",
    parseState: "pristine",
    parsed: null,
    books: [],
  });
}, 60000);

it("does not put the books of an older import into a newer import", async () => {
  const { logic, searches, answerSearch, savedImport, bookKeys } =
    await setup();
  logic.onEnrichChange(false);
  await logic.processText(ATOMIC_TEXT);
  logic.onEnrichChange(true);
  await searches.next(0);

  const newerImport = logic.processText(CLIPPINGS_TEXT);
  await answerSearch(1);
  await newerImport;
  await answerSearch(0);

  expect(bookKeys()).toEqual([THINKING_KEY, ATOMIC_KEY]);
  expect(await savedImport()).toMatchObject({
    bookMetadata: [
      { clientBookKey: THINKING_KEY },
      { clientBookKey: ATOMIC_KEY },
    ],
  });
}, 60000);

it.each([
  { search: "of the import", isImport: true },
  { search: "that the user turned on", isImport: false },
])(
  "keeps the plain books when the user turns off the book search $search",
  async ({ isImport }) => {
    const { logic, searches, answerSearch, savedImport } = await setup();
    let work: Promise<void> = Promise.resolve();
    if (isImport) work = logic.processText(CLIPPINGS_TEXT);
    else {
      logic.onEnrichChange(false);
      await logic.processText(CLIPPINGS_TEXT);
      logic.onEnrichChange(true);
    }
    await searches.next(0);

    logic.onEnrichChange(false);
    await answerSearch(0);
    await work;

    await vi.waitFor(async () =>
      expect(await savedImport()).toMatchObject({
        shouldEnrich: false,
        bookMetadataEnrichmentStatus: "not-requested",
      }),
    );
    expect(logic.state).toMatchObject({
      status: "success",
      shouldEnrich: false,
      enrichState: "pristine",
      bookMetadataEnrichmentStatus: "not-requested",
    });
    expect(logic.state.books[0]).toMatchObject({ clientBookKey: THINKING_KEY });
    expect(logic.state.books[0].publisher).toBeUndefined();
  },
  60000,
);

const choose = (logic: KindleClippingsToolLandingLogic, file: File) =>
  logic.onDrop({
    preventDefault: () => undefined,
    dataTransfer: { files: [file] },
  } as never);

it("keeps the file that the user chose last", async () => {
  const { logic, savedImport, bookKeys } = await setup();
  logic.onEnrichChange(false);
  const older = deferred<string>();

  choose(logic, textFile("older.txt", older.promise));
  choose(logic, textFile("newer.txt", Promise.resolve(ATOMIC_TEXT)));
  await vi.waitFor(async () =>
    expect(await savedImport()).toMatchObject({ filename: "newer.txt" }),
  );
  older.resolve(CLIPPINGS_TEXT);
  await settled();

  expect(logic.state.filename).toBe("newer.txt");
  expect(bookKeys()).toEqual([ATOMIC_KEY]);
  expect(await savedImport()).toMatchObject({ filename: "newer.txt" });
}, 60000);

it("keeps the text that the user parses while a file still loads", async () => {
  const { logic, savedImport, bookKeys } = await setup();
  logic.onEnrichChange(false);
  const file = deferred<string>();
  choose(logic, textFile("older.txt", file.promise));

  await logic.processText(ATOMIC_TEXT);
  file.resolve(CLIPPINGS_TEXT);
  await settled();

  expect(logic.state.readFileState).toBe("pristine");
  expect(bookKeys()).toEqual([ATOMIC_KEY]);
  expect(await savedImport()).toMatchObject({ sourceText: ATOMIC_TEXT });
}, 60000);

it("keeps the newer import when the book refresh of a restored import ends late", async () => {
  const { logic, createLogic, searches, answerSearch, savedImport } =
    await setup();
  const failedSearch = logic.processText(CLIPPINGS_TEXT);
  (await searches.next(0)).reply.reject(new Error("Google Books quota"));
  await failedSearch;
  const reopened = createLogic();
  const restored = reopened.initialize();
  await searches.next(1);
  expect(reopened.state.sourceText).toBe(CLIPPINGS_TEXT);

  const newerImport = reopened.processText(ATOMIC_TEXT);
  await answerSearch(2);
  await newerImport;
  await answerSearch(1);
  await restored;

  expect(reopened.state.books.map((book) => book.clientBookKey)).toEqual([
    ATOMIC_KEY,
  ]);
  expect(await savedImport()).toMatchObject({ sourceText: ATOMIC_TEXT });
}, 60000);

it("keeps the import of a new page when the book refresh of a closed page ends late", async () => {
  const { logic, createLogic, searches, answerSearch, savedImport } =
    await setup();
  const failedSearch = logic.processText(CLIPPINGS_TEXT);
  (await searches.next(0)).reply.reject(new Error("Google Books quota"));
  await failedSearch;
  const closed = createLogic();
  // The close cancels the start.
  const restored = closed.initialize().catch(() => undefined);
  await searches.next(1);
  const closing = closed.cleanup();

  const newerImport = logic.processText(ATOMIC_TEXT);
  await answerSearch(2);
  await newerImport;
  await answerSearch(1);
  await restored;
  await closing;

  expect(await savedImport()).toMatchObject({ sourceText: ATOMIC_TEXT });
}, 60000);

it("removes the notice of a failed book search when the refresh finds the books", async () => {
  const { logic, createLogic, searches, answerSearch, savedImport } =
    await setup();
  const failedSearch = logic.processText(CLIPPINGS_TEXT);
  (await searches.next(0)).reply.reject(new Error("Google Books quota"));
  await failedSearch;
  expect(await savedImport()).toMatchObject({ notice: expect.any(String) });

  const reopened = createLogic();
  const restored = reopened.initialize();
  await answerSearch(1);
  await restored;

  expect(reopened.state.notice).toBeNull();
  expect(await savedImport()).toMatchObject({ notice: null });
}, 60000);

it("saves the start of the import when the page closes, but opens no dashboard", async () => {
  const { logic, savedImport, openedUrls, capturedErrors } = await setup();
  logic.onEnrichChange(false);
  await logic.processText(ATOMIC_TEXT);

  const saving = logic.onSaveAndSearchClick();
  await logic.cleanup();
  await saving;

  await vi.waitFor(async () =>
    expect(await savedImport()).toMatchObject({
      sourceText: ATOMIC_TEXT,
      manualImportStartedAt: expect.any(Number),
    }),
  );
  await settled();
  expect(openedUrls).toEqual([]);
  expect(capturedErrors).toEqual([]);
}, 60000);

it("reports a failed save and search one time", async () => {
  const { logic, upgradeDatabase, openedUrls, capturedErrors } = await setup();
  logic.onEnrichChange(false);
  await logic.processText(ATOMIC_TEXT);
  await upgradeDatabase();

  await logic.onSaveAndSearchClick();

  expect(logic.state).toMatchObject({
    saveAndSearchState: "error",
    saveAndSearchError: expect.stringContaining("version"),
  });
  expect(capturedErrors).toMatchObject([
    {
      type: "captureError",
      options: { context: "kindle-clippings:save-and-search" },
    },
  ]);
  expect(openedUrls).toEqual([]);
}, 60000);

const reportOf = (context: string) => ({
  type: "captureError",
  options: { context },
});

it("keeps the import on the page when its save fails, and reports it one time", async () => {
  const { logic, upgradeDatabase, savedImport, bookKeys, capturedErrors } =
    await setup();
  logic.onEnrichChange(false);
  await upgradeDatabase();

  await logic.processText(CLIPPINGS_TEXT);

  expect(logic.state).toMatchObject({
    status: "success",
    parseState: "success",
    persistImportState: "error",
    persistImportError: expect.stringContaining("version"),
    saveTimestampState: "success",
  });
  expect(bookKeys()).toEqual([THINKING_KEY, ATOMIC_KEY]);
  expect(await savedImport()).toBeUndefined();
  expect(capturedErrors).toMatchObject([
    reportOf("kindle-clippings:write-import-state"),
  ]);
}, 60000);

it("saves the import of a closed page when the save of the parse time fails", async () => {
  const { logic, searches, answerSearch, savedImport, ...page } = await setup();
  const processing = logic.processText(CLIPPINGS_TEXT);
  await searches.next(0);
  await page.fillLocalStorage();

  await logic.cleanup();
  await answerSearch(0);
  await processing;

  expect(await savedImport()).toMatchObject({ sourceText: CLIPPINGS_TEXT });
  expect(page.capturedErrors).toMatchObject([
    reportOf("kindle-clippings:save-timestamp"),
  ]);
}, 60000);

it("reports a failed save of a closed page one time", async () => {
  const { logic, searches, answerSearch, savedImport, ...page } = await setup();
  logic.onEnrichChange(false);
  await logic.processText(CLIPPINGS_TEXT);
  const before = await savedImport();
  logic.onEnrichChange(true);
  await searches.next(0);
  await page.upgradeDatabase();

  await logic.cleanup();
  await answerSearch(0);
  await vi.waitFor(() => expect(page.capturedErrors).toHaveLength(1));
  // A second try would add its report after this read of the browser.
  expect(await savedImport()).toEqual(before);
  await settled();

  expect(page.capturedErrors).toMatchObject([
    reportOf("kindle-clippings:write-import-state"),
  ]);
}, 60000);
