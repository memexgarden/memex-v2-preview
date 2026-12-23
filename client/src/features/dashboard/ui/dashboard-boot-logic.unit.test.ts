import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentBatchInput } from "@app/common/features/page-interactions/handlers/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { KindleClippingsToolBackgroundLogic } from "@/features/kindle-clippings/logic/kindle-clippings-tool-background-logic";
import { openKindleClippingsStorage } from "@/features/kindle-clippings/storage/test-kindle-clippings-storage";
import type { StoredKindleClippingsImportState } from "@/features/kindle-clippings/storage/types";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { DashboardInnerProps } from "../types";
import { DashboardBootLogic } from "./dashboard-boot-logic";

const BOOK_KEY = "attention";
const STORED_IMPORT: Omit<StoredKindleClippingsImportState, "id"> = {
  savedAt: 2_000,
  manualImportStartedAt: 1_500,
  sourceText: "",
  filename: null,
  format: "csv",
  shouldEnrich: false,
  dateFilterFromPreset: "beginning",
  dateFilterToPreset: "today",
  lastSuccessfulParseAt: null,
  parsed: {
    books: [
      {
        clientBookKey: BOOK_KEY,
        title: "The Book",
        isbn_13: ["9780306406157"],
      },
    ],
    highlights: [
      {
        id: "clipping-1",
        bookKey: BOOK_KEY,
        title: "The Book",
        type: "highlight",
        content: "A saved highlight",
        rawMetadata: "",
        sourceIndex: 0,
      },
    ],
    rawBlockCount: 1,
    parsedBlockCount: 1,
  },
  bookMetadata: [],
  selectedBookKey: null,
  query: "",
  notice: null,
};

/** The app after an auth redirect, with a Kindle import in the browser storage. */
async function setup() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, capturedErrors } = app;
  const clippings = await openKindleClippingsStorage();
  onTestFinished(() => clippings.close());
  await clippings.storage.saveLastImportState(STORED_IMPORT);
  window.history.replaceState(null, "", "/dashboard?kindleImport=auth");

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

  const saves = holdCloudCalls<SaveContentBatchInput>(
    cloud,
    "save-content-entity",
  );
  /** The server accepts the waiting batch. */
  const accept = async (index: number) => {
    const { input, reply } = await saves.next(index);
    reply.resolve({
      results: input.items.map(({ data }) => ({
        ok: true,
        isNew: true,
        entity: data,
      })),
    });
  };
  const messages: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event);
  });
  const uiCapabilities = createAppUICapabilities();
  const loadedImport = Promise.withResolvers<void>();
  const { errorHandling, pageInteractions } = app.bgModules;
  const props: Partial<DashboardInnerProps> = {
    events: globalLogic.events,
    services: app.uiServices,
    uiCapabilities,
    // A spread of the RPC client copies no modules, so the used ones are named.
    bgModules: {
      ...app.bgModules,
      errorHandling,
      pageInteractions,
      kindleClippingsTool,
    },
    globalLogic,
  };
  const logic = new DashboardBootLogic({
    initialInputs: {
      props: props as DashboardInnerProps,
      userId: undefined,
      kindleImport: {
        ...uiCapabilities.kindleImport,
        loadDashboardImport: async () => {
          await loadedImport.promise;
          return uiCapabilities.kindleImport.loadDashboardImport();
        },
      },
      benchmark: null,
      initialColumns: [],
      isSearchActive: true,
      accountMenuVariant: null,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    ...app,
    logic,
    saves,
    accept,
    messages,
    finishLoad: loadedImport.resolve,
    storedRows: clippings.rows,
    reports: () =>
      capturedErrors.filter(
        (event) =>
          event.type === "captureError" &&
          event.options?.context?.includes("Kindle import"),
      ),
    importedEntities: () =>
      Object.values(globalLogic.state.contentEntities).map((entity) => ({
        type: entity.type,
        saveState:
          "kindleImportSaveState" in entity
            ? entity.kindleImportSaveState
            : undefined,
      })),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const SAVED_ROWS = [{ id: "last-manual-import-started-at", startedAt: 1_500 }];
const entitiesIn = (saveState: string | undefined) => [
  { type: "book", saveState },
  { type: "selector", saveState },
  { type: "annotation", saveState },
];

it("saves the stored Kindle import and clears it", async () => {
  const page = await setup();
  page.finishLoad();
  await page.accept(0);
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(SAVED_ROWS),
  );
  expect(page.importedEntities()).toEqual(entitiesIn(undefined));
  expect(page.reports()).toEqual([]);
}, 30_000);

it("records a submitted import after the dashboard closes", async () => {
  const page = await setup();
  page.finishLoad();
  await page.saves.next();

  await page.logic.cleanup();
  await page.accept(0);
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(SAVED_ROWS),
  );
  expect(page.importedEntities()).toEqual(entitiesIn(undefined));
  await settle();
  expect(page.saves.calls).toHaveLength(2);
}, 30_000);

it("reports a failed save one time after the dashboard closes and keeps the stored import", async () => {
  const page = await setup();
  page.finishLoad();
  const { reply } = await page.saves.next();

  await page.logic.cleanup();
  reply.reject(new Error("Book import failed"));

  await vi.waitFor(() => expect(page.reports()).toHaveLength(1));
  await settle();
  expect(page.reports()).toMatchObject([
    { options: { context: "Failed to save the Kindle import" } },
  ]);
  expect(page.messages).toMatchObject([
    { errorCategory: "red", message: expect.stringContaining("failed") },
  ]);
  expect(page.importedEntities()).toEqual(entitiesIn("error"));
  expect(await page.storedRows()).toMatchObject([
    { id: "last-import", savedAt: 2_000 },
  ]);
}, 30_000);

it("does not submit an import when the dashboard closes before the save", async () => {
  const page = await setup();

  await page.logic.cleanup();
  page.finishLoad();
  await settle();

  expect(page.saves.calls).toEqual([]);
  expect(page.importedEntities()).toEqual([]);
  expect(page.messages).toEqual([]);
  expect(page.reports()).toEqual([]);
}, 30_000);

it("shows nothing of a submitted import to the next account", async () => {
  const page = await setup();
  page.finishLoad();
  await page.accept(0);
  await page.saves.next(1);

  await page.switchTo(page.second);
  page.globalLogic.acceptAuthenticatedUser(page.secondUser);
  const cached = page.globalLogic.state.contentEntities;
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(SAVED_ROWS),
  );
  expect(page.globalLogic.state.contentEntities).toEqual(cached);
  expect(page.messages).toEqual([]);
}, 30_000);
