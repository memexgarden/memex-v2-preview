import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DashboardKindleClippingsImportOverlayLogic } from "./dashboard-kindle-clippings-import-overlay-logic";
import { createDeferredRpc } from "./test-import-progress";

type LogicInputs = ConstructorParameters<
  typeof DashboardKindleClippingsImportOverlayLogic
>[0]["initialInputs"];

/** An overlay on a parsed clippings file. Each save waits for its own reply. */
function setup(readSavedBooks: () => unknown[] = () => []) {
  const saves = createDeferredRpc<void, void>();
  const steps: string[] = [];
  const saveLastManualImport = vi.fn(async () => {});
  const emitDetached = vi.fn();
  const onClose = vi.fn();
  const cacheWrites = vi.fn();
  const globalState: { contentEntities: object; user?: { id: string } } = {
    contentEntities: {},
    user: { id: "user-a" },
  };
  const uiContext = {
    events: { emitDetached },
    bgModules: {
      pageInteractions: {},
      errorHandling: { events: { emitDetached: vi.fn() } },
      kindleClippingsTool: { saveLastManualImport },
    },
    globalLogic: {
      state: globalState,
      addContentEntitiesAndReferencesToCache: () => {},
      addContentEntitiesToCache: cacheWrites,
      runWithTabBlocking: (run: () => Promise<void>) => run(),
    },
    uiCapabilities: {
      kindleImport: {
        loadDashboardImport: async () => ({
          prepareDashboardImport: async () => ({
            contentEntities: [],
            referencesByContentEntityId: {},
            skippedBooks: [],
            skippedBookKeys: ["skipped"],
            importContentEntityIds: [],
          }),
          formatSkippedBooksMessage: () => null,
          savePreparedDashboardImport: () => {
            steps.push("save");
            return saves.call();
          },
          updateDashboardImportContentEntitySaveState: readSavedBooks,
        }),
      },
    },
  };
  const inputs = {
    sourceText: "clippings",
    manualImportStartedAt: 2_000,
    previousManualImport: { startedAt: 1_000, skippedBookKeys: [] },
    uiContext,
    onClose,
    tool: { getBookMetadataForStorage: () => [] },
    landingState: { parsed: {}, canExport: true, books: [] },
    onEnrichChange: (value: boolean) => steps.push(`enrich ${value}`),
    setDateFilterFromTimestamp: (value: number) => steps.push(`from ${value}`),
    processText: async (text: string) => {
      steps.push(`process ${text}`);
    },
  } as unknown as LogicInputs;
  const logic = new DashboardKindleClippingsImportOverlayLogic({
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  return {
    logic,
    steps,
    onClose,
    cacheWrites,
    signOut: () => {
      delete globalState.user;
    },
    switchAccount: () => {
      globalState.user = { id: "user-b" };
    },
    emitDetached,
    saveLastManualImport,
    nextSave: saves.queue.next,
  };
}

describe("DashboardKindleClippingsImportOverlayLogic", () => {
  it("processes only the clippings after the previous import", async () => {
    const { logic, steps } = setup();

    await logic.initialize();

    expect(steps).toEqual(["enrich true", "from 1001", "process clippings"]);
  });

  it("finishes an import after the overlay closed", async () => {
    const overlay = setup();
    await overlay.logic.initialize();
    const imported = overlay.logic.handleImport();
    const save = await overlay.nextSave();
    expect(overlay.steps).toContain("save");

    await overlay.logic.cleanup();
    save.resolve();
    await imported;

    expect(overlay.saveLastManualImport).toHaveBeenCalledWith({
      userId: "user-a",
      startedAt: 2_000,
      skippedBookKeys: ["skipped"],
    });
    expect(overlay.onClose).not.toHaveBeenCalled();
    expect(overlay.emitDetached).not.toHaveBeenCalled();
  });
});

it("does not submit the same clippings import again after a restart", async () => {
  const overlay = setup();
  await overlay.logic.initialize();
  const imported = overlay.logic.handleImport();
  const save = await overlay.nextSave();
  expect(overlay.steps).toContain("save");
  await overlay.logic.cleanup();
  save.resolve();
  await imported;
  await overlay.logic.initialize();
  const second = overlay.logic.handleImport();
  expect(overlay.logic.state.saveState).not.toBe("running");
  await second;
  expect(overlay.steps.filter((step) => step === "save")).toHaveLength(1);
  expect(overlay.saveLastManualImport).toHaveBeenCalledTimes(1);
});

it("shows the error and allows a retry when the saved books cannot be read", async () => {
  const overlay = setup(() => {
    throw new Error("A saved book has no content");
  });
  await overlay.logic.initialize();
  for (const saves of [1, 2]) {
    const imported = overlay.logic.handleImport();
    const save = await overlay.nextSave();
    expect(overlay.steps.filter((step) => step === "save")).toHaveLength(saves);
    save.resolve();
    await imported;
  }

  expect(overlay.logic.state).toMatchObject({
    saveState: "error",
    saveError: "A saved book has no content",
  });
  expect(overlay.emitDetached).toHaveBeenLastCalledWith({
    type: "showError",
    errorCategory: "red",
    message: "A saved book has no content",
  });
  expect(overlay.onClose).not.toHaveBeenCalled();
});

it("finishes an import after an account change and shows nothing to the next account", async () => {
  const overlay = setup();
  await overlay.logic.initialize();
  const imported = overlay.logic.handleImport();
  const save = await overlay.nextSave();
  expect(overlay.steps).toContain("save");

  overlay.switchAccount();
  save.resolve();
  await imported;

  expect(overlay.logic.state.saveState).toBe("success");
  expect(overlay.saveLastManualImport).toHaveBeenCalledWith({
    userId: "user-a",
    startedAt: 2_000,
    skippedBookKeys: ["skipped"],
  });
  expect(overlay.cacheWrites).not.toHaveBeenCalled();
  expect(overlay.emitDetached).not.toHaveBeenCalled();
});

it("stops before saving if the account signed out before import", async () => {
  const overlay = setup();
  await overlay.logic.initialize();
  overlay.signOut();
  await overlay.logic.handleImport();
  expect(overlay.steps).not.toContain("save");
  expect(overlay.logic.state.saveError).toContain("Your account changed");
  expect(overlay.saveLastManualImport).not.toHaveBeenCalled();
});
