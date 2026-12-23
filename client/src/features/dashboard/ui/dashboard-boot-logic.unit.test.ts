// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { DashboardBootLogic } from "./dashboard-boot-logic";

type BootInputs = ConstructorParameters<
  typeof DashboardBootLogic
>[0]["initialInputs"];

const STORED_IMPORT = { savedAt: 2_000, manualImportStartedAt: 1_500 };

/** A dashboard that an auth redirect opened for a stored Kindle import. */
async function openDashboard() {
  const save = Promise.withResolvers<void>();
  const load = Promise.withResolvers<void>();
  const saveBatches = vi.fn(() => save.promise);
  const savedStarts: number[] = [];
  const deleteLastImportState = vi.fn(async () => {});
  const cacheUpdates: unknown[] = [];
  const messages: { errorCategory: string; message: string }[] = [];
  const captured: { error: unknown; options: { context: string } }[] = [];
  const globalState = { contentEntities: {}, user: { id: "user-a" } };
  const inputs = {
    props: {
      events: {
        emitDetached: (event: (typeof messages)[number]) =>
          void messages.push(event),
      },
      services: { webExtension: { hasRuntimeId: () => false } },
      uiCapabilities: { dashboard: { postWebViewReady: () => {} } },
      bgModules: {
        errorHandling: {
          events: {
            emitDetached: (event: (typeof captured)[number]) =>
              void captured.push(event),
          },
        },
        kindleClippingsTool: {
          getLastImportState: async () => STORED_IMPORT,
          saveLastManualImportStartedAt: async (startedAt: number) =>
            void savedStarts.push(startedAt),
          deleteLastImportState,
        },
      },
      globalLogic: {
        state: globalState,
        releaseDeferredBootBundle: () => {},
        addContentEntitiesAndReferencesToCache: () => {},
        addContentEntitiesToCache: (update: unknown) =>
          void cacheUpdates.push(update),
        runWithTabBlocking: (run: () => Promise<void>) => run(),
      },
    },
    userId: undefined,
    kindleImport: {
      isAuthIntent: () => true,
      loadDashboardImport: async () => {
        await load.promise;
        return {
          prepareDashboardImport: async () => ({
            key: "import",
            contentEntities: [],
            referencesByContentEntityId: {},
            displayContentEntityIds: [],
            importContentEntityIds: [],
            skippedBooks: [],
          }),
          formatSkippedBooksMessage: () => null,
          savePreparedDashboardImport: saveBatches,
          updateDashboardImportContentEntitySaveState: (update: {
            state?: string;
          }) => update.state ?? "saved",
        };
      },
    },
    benchmark: null,
    initialColumns: [],
    isSearchActive: true,
    accountMenuVariant: null,
  } as unknown as BootInputs;
  const logic = new DashboardBootLogic({ initialInputs: inputs });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    logic,
    load,
    save,
    saveBatches,
    savedStarts,
    deleteLastImportState,
    cacheUpdates,
    messages,
    captured,
    submit: async () => {
      load.resolve();
      await vi.waitFor(() => expect(saveBatches).toHaveBeenCalledOnce());
    },
    switchAccount: () => {
      globalState.user = { id: "user-b" };
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("saves the stored Kindle import and clears it", async () => {
  const page = await openDashboard();
  await page.submit();
  page.save.resolve();

  await vi.waitFor(() =>
    expect(page.deleteLastImportState).toHaveBeenCalledOnce(),
  );
  expect(page.cacheUpdates).toEqual(["saved"]);
  expect(page.savedStarts).toEqual([1_500]);
  expect(page.captured).toEqual([]);
});

it("records a submitted import after the dashboard closes", async () => {
  const page = await openDashboard();
  await page.submit();

  await page.logic.cleanup();
  page.save.resolve();

  await vi.waitFor(() =>
    expect(page.deleteLastImportState).toHaveBeenCalledOnce(),
  );
  expect(page.savedStarts).toEqual([1_500]);
  expect(page.cacheUpdates).toEqual(["saved"]);
  await settle();
  expect(page.saveBatches).toHaveBeenCalledOnce();
});

it("reports a failed save one time after the dashboard closes and keeps the stored import", async () => {
  const page = await openDashboard();
  await page.submit();

  await page.logic.cleanup();
  const failure = new Error("Book import failed");
  page.save.reject(failure);

  await vi.waitFor(() => expect(page.captured).toHaveLength(1));
  await settle();
  expect(page.captured).toEqual([
    expect.objectContaining({
      error: failure,
      options: {
        context: "Failed to save the Kindle import",
        errorClass: "yellow",
      },
    }),
  ]);
  expect(page.messages).toEqual([
    expect.objectContaining({
      errorCategory: "red",
      message: "Book import failed",
    }),
  ]);
  expect(page.cacheUpdates).toEqual(["error"]);
  expect(page.savedStarts).toEqual([]);
  expect(page.deleteLastImportState).not.toHaveBeenCalled();
});

it("does not submit an import when the dashboard closes before the save", async () => {
  const page = await openDashboard();

  await page.logic.cleanup();
  page.load.resolve();
  await settle();

  expect(page.saveBatches).not.toHaveBeenCalled();
  expect(page.messages).toEqual([]);
  expect(page.captured).toEqual([]);
});

it("shows nothing of a submitted import to the next account", async () => {
  const page = await openDashboard();
  await page.submit();

  page.switchAccount();
  page.save.resolve();

  await vi.waitFor(() =>
    expect(page.deleteLastImportState).toHaveBeenCalledOnce(),
  );
  expect(page.cacheUpdates).toEqual([]);
  expect(page.messages).toEqual([]);
});
