// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentBatchInput } from "@app/common/features/page-interactions/handlers/types";
import type { KindleDashboardImportModule } from "@/features/kindle-import/types";
import type { PreparedKindleDashboardImport } from "@/features/kindle-import/utils/dashboard-import";
import {
  formatSkippedKindleImportBooksMessage,
  savePreparedKindleDashboardImport,
  updateKindleImportContentEntitySaveState,
} from "@/features/kindle-import/utils/dashboard-import";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { DashboardBootLogic } from "./dashboard-boot-logic";
import { DashboardKindleClippingsImportOverlayLogic } from "./dashboard-kindle-clippings-import-overlay-logic";

const BOOK = { id: "0708c211-06f0-5620-8f9a-7c816f94e620", type: "book" };
const NOTE = { id: "0708c211-06f0-5620-8f9a-7c816f94e621", type: "annotation" };

/** One book and one highlight. The real import and background code save them. */
function setup() {
  const background = makePageInteractionsRpc(undefined, locks);
  const answer = Promise.withResolvers<void>();
  background.callFunction.mockImplementation(async (_name, input) => {
    const { items } = input as SaveContentBatchInput;
    if (background.callFunction.mock.calls.length === 1) await answer.promise;
    return {
      results: items.map(({ data }) => ({
        ok: true,
        isNew: true,
        entity: data,
      })),
    };
  });
  const prepared = {
    key: "import",
    contentEntities: [BOOK, NOTE],
    referencesByContentEntityId: {},
    displayContentEntityIds: [],
    importContentEntityIds: [BOOK.id, NOTE.id],
    bookContentEntityIds: [BOOK.id],
    skippedBooks: [],
    bookBatch: { items: [{ data: BOOK }] },
    annotationBatch: { items: [{ data: NOTE }] },
  } as unknown as PreparedKindleDashboardImport;
  const kindleImport = {
    isAuthIntent: () => true,
    loadDashboardImport: async (): Promise<KindleDashboardImportModule> => ({
      prepareDashboardImport: async () => prepared,
      formatSkippedBooksMessage: formatSkippedKindleImportBooksMessage,
      savePreparedDashboardImport: savePreparedKindleDashboardImport,
      updateDashboardImportContentEntitySaveState:
        updateKindleImportContentEntitySaveState,
    }),
  };
  const state = { user: { id: "u" }, contentEntities: {} };
  const cacheWrites = vi.fn();
  const showMessage = vi.fn();
  const captureErrors = vi.fn();
  const storeImportTime = vi.fn(async () => {});
  const context = {
    events: { emitDetached: showMessage },
    services: { webExtension: { hasRuntimeId: () => true } },
    uiCapabilities: { kindleImport, dashboard: { postWebViewReady() {} } },
    globalLogic: {
      state,
      addContentEntitiesAndReferencesToCache: () => {},
      addContentEntitiesToCache: cacheWrites,
      releaseDeferredBootBundle: () => {},
      runWithTabBlocking: (run: () => Promise<void>) => run(),
    },
    bgModules: {
      pageInteractions: background.logic,
      errorHandling: { events: { emitDetached: captureErrors } },
      kindleClippingsTool: {
        getLastImportState: async () => ({ savedAt: 1 }),
        saveLastManualImportStartedAt: storeImportTime,
        deleteLastImportState: async () => {},
      },
    },
  };
  return {
    context,
    kindleImport,
    background,
    cacheWrites,
    showMessage,
    captureErrors,
    storeImportTime,
    finishBooks: () => answer.resolve(),
    signInOther: () => {
      state.user = { id: "b" };
      background.getCurrentUser.mockResolvedValue({ uid: "b" });
      background.getCurrentSession.mockImplementation(async (account) =>
        account?.userId === "b" ? { accessToken: "session of b" } : null,
      );
    },
  };
}

type App = ReturnType<typeof setup>;

function importFromOverlay({ context }: App) {
  const logic = new DashboardKindleClippingsImportOverlayLogic({
    initialInputs: {
      sourceText: "clippings",
      manualImportStartedAt: 2,
      previousManualImportStartedAt: null,
      uiContext: context,
      onClose: () => {},
      tool: { getBookMetadataForStorage: () => [] },
      landingState: { parsed: {}, canExport: true, books: [] },
    } as never,
  });
  onTestFinished(() => logic.cleanup());
  void logic.handleImport();
}

function importAfterSignIn({ context, kindleImport }: App) {
  const logic = new DashboardBootLogic({
    initialInputs: {
      props: context,
      // Without a user here, the dashboard preloads no other code.
      userId: undefined,
      kindleImport,
      benchmark: null,
      initialColumns: [],
      isSearchActive: false,
      accountMenuVariant: null,
    } as never,
  });
  onTestFinished(() => logic.cleanup());
  void logic.initialize();
}

it.each([
  ["from the overlay", importFromOverlay],
  ["after the sign-in", importAfterSignIn],
])(
  "keeps the highlights of a Kindle import %s out of the next account",
  async (_name, start) => {
    const app = setup();
    start(app);
    await expect
      .poll(() => app.background.callFunction.mock.calls.length)
      .toBe(1);
    app.signInOther();
    app.finishBooks();

    await expect
      .poll(() => app.showMessage.mock.calls)
      .toEqual([
        [
          {
            type: "showError",
            errorCategory: "red",
            message: "Your account changed.",
          },
        ],
      ]);
    expect(app.background.callFunction.mock.calls).toEqual([
      [
        "save-content-entity",
        { items: [{ data: BOOK }] },
        { accessToken: "t" },
      ],
    ]);
    expect(app.captureErrors).toHaveBeenCalledTimes(1);
    expect(app.cacheWrites).not.toHaveBeenCalled();
    expect(app.storeImportTime).not.toHaveBeenCalled();
    expect(await app.background.outbox.rows()).toEqual([]);
  },
);

it.each([
  ["from the overlay", importFromOverlay],
  ["after the sign-in", importAfterSignIn],
])("saves the books and then the highlights %s", async (_name, start) => {
  const app = setup();
  start(app);
  app.finishBooks();

  await expect.poll(() => app.storeImportTime.mock.calls.length).toBe(1);
  expect(
    app.background.callFunction.mock.calls.map(([, input]) => input),
  ).toEqual([{ items: [{ data: BOOK }] }, { items: [{ data: NOTE }] }]);
  expect(app.cacheWrites).toHaveBeenCalledTimes(1);
  expect(app.captureErrors).not.toHaveBeenCalled();
});
