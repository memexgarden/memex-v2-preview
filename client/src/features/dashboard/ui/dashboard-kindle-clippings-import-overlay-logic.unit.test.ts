import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DashboardKindleClippingsImportOverlayLogic } from "./dashboard-kindle-clippings-import-overlay-logic";

type LogicInputs = ConstructorParameters<
  typeof DashboardKindleClippingsImportOverlayLogic
>[0]["initialInputs"];

/** An overlay on a parsed clippings file. `finishSave` ends the save. */
function setup() {
  let finishSave = () => {};
  const steps: string[] = [];
  const saveLastManualImportStartedAt = vi.fn(async () => {});
  const emitDetached = vi.fn();
  const onClose = vi.fn();
  const uiContext = {
    events: { emitDetached },
    bgModules: { kindleClippingsTool: { saveLastManualImportStartedAt } },
    globalLogic: {
      state: { contentEntities: {} },
      addContentEntitiesAndReferencesToCache: () => {},
      addContentEntitiesToCache: () => {},
      runWithTabBlocking: (run: () => Promise<void>) => run(),
    },
    uiCapabilities: {
      kindleImport: {
        loadDashboardImport: async () => ({
          prepareDashboardImport: async () => ({
            contentEntities: [],
            referencesByContentEntityId: {},
            skippedBooks: [],
            importContentEntityIds: [],
          }),
          formatSkippedBooksMessage: () => null,
          savePreparedDashboardImport: () =>
            new Promise<void>((resolve) => {
              steps.push("save");
              finishSave = resolve;
            }),
          updateDashboardImportContentEntitySaveState: () => [],
        }),
      },
    },
  };
  const inputs = {
    sourceText: "clippings",
    manualImportStartedAt: 2_000,
    previousManualImportStartedAt: 1_000,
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
    emitDetached,
    saveLastManualImportStartedAt,
    finishSave: () => finishSave(),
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
    await vi.waitFor(() => expect(overlay.steps).toContain("save"));

    await overlay.logic.cleanup();
    overlay.finishSave();
    await imported;

    expect(overlay.saveLastManualImportStartedAt).toHaveBeenCalledWith(2_000);
    expect(overlay.onClose).not.toHaveBeenCalled();
    expect(overlay.emitDetached).not.toHaveBeenCalled();
  });
});

it("does not submit the same clippings import again after a restart", async () => {
  const overlay = setup();
  await overlay.logic.initialize();
  const imported = overlay.logic.handleImport();
  await vi.waitFor(() => expect(overlay.steps).toContain("save"));
  await overlay.logic.cleanup();
  overlay.finishSave();
  await imported;
  await overlay.logic.initialize();
  const second = overlay.logic.handleImport();
  expect(overlay.logic.state.saveState).not.toBe("running");
  await second;
  expect(overlay.steps.filter((step) => step === "save")).toHaveLength(1);
  expect(overlay.saveLastManualImportStartedAt).toHaveBeenCalledTimes(1);
});
