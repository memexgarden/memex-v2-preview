import { describe, expect, it, vi } from "vitest";
import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import {
  group,
  preference,
  reportedContexts,
  setupManager,
} from "./test-auto-tagging-manager-logic";

const RECT = {} as DOMRect;
const MODEL = createProviderRuntimeModelSelectionValue("codex", "gpt-new");

function saveMenuItem(
  logic: Awaited<ReturnType<typeof setupManager>>["logic"],
  id: string,
) {
  const item = logic
    .getSaveMenuItems(logic.state)
    .find((candidate) => candidate.id === id);
  if (!item) throw new Error(`No save menu item ${id}`);
  return item;
}

describe("AutoTaggingManagerLogic full library scan count", () => {
  it("counts the library when the save menu opens", async () => {
    const { logic, backend } = await setupManager();
    logic.openSaveMenu(RECT);
    expect(logic.state.fullLibraryScanCountState).toBe("loading");
    expect(saveMenuItem(logic, "full-library").disabled).toBe(true);
    await vi.waitFor(() =>
      expect(logic.state.fullLibraryScanCountState).toBe("ready"),
    );
    expect(
      backend.pageInteractions.getAutoTaggingBackfillEstimate,
    ).toHaveBeenCalledWith({ target: { type: "library" } });
    expect(logic.getFullLibraryScanLabel(logic.state)).toBe("Scans 3 items");
    expect(saveMenuItem(logic, "full-library").disabled).toBe(false);
  });

  it("keeps the count of the last opened menu", async () => {
    const { logic, backend } = await setupManager();
    const first = Promise.withResolvers<{ eligibleCount: number }>();
    backend.pageInteractions.getAutoTaggingBackfillEstimate.mockReturnValueOnce(
      first.promise,
    );
    logic.openSaveMenu(RECT);
    logic.openSaveMenu(RECT);
    await vi.waitFor(() => expect(logic.state.fullLibraryScanCount).toBe(3));
    first.resolve({ eligibleCount: 99 });
    await new Promise((resolve) => setTimeout(resolve));
    expect(logic.state.fullLibraryScanCount).toBe(3);
  });

  it("drops the count of a draft that changed or a menu that closed", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    for (const [stop, state] of [
      [() => logic.toggleAddTag("b"), "idle"],
      [logic.closeSaveMenu, "loading"],
    ] as const) {
      const count = Promise.withResolvers<{ eligibleCount: number }>();
      backend.pageInteractions.getAutoTaggingBackfillEstimate.mockReturnValueOnce(
        count.promise,
      );
      logic.openSaveMenu(RECT);
      stop();
      count.resolve({ eligibleCount: 99 });
      await new Promise((resolve) => setTimeout(resolve));
      expect(logic.state).toMatchObject({
        fullLibraryScanCount: null,
        fullLibraryScanCountState: state,
      });
    }
  });

  it("shows and reports a failed count", async () => {
    const { logic, backend } = await setupManager();
    backend.pageInteractions.getAutoTaggingBackfillEstimate.mockRejectedValue(
      new Error("offline"),
    );
    logic.openSaveMenu(RECT);
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        fullLibraryScanCountState: "error",
        errorMessage: "Could not count the library items: offline",
      }),
    );
    expect(reportedContexts(backend)).toEqual([
      "red: Auto-tagging full library scan count failed",
    ]);
  });

  it("does not report reads that fail after cleanup", async () => {
    const { logic, backend } = await setupManager();
    const count = Promise.withResolvers<{ eligibleCount: number }>();
    const model = Promise.withResolvers<ReturnType<typeof preference>>();
    backend.pageInteractions.getAutoTaggingBackfillEstimate.mockReturnValue(
      count.promise,
    );
    backend.aiExecutions.getTaskPreference.mockReturnValue(model.promise);
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    logic.openSaveMenu(RECT);
    logic.applyToFullLibrary();
    await vi.waitFor(() =>
      expect(backend.aiExecutions.getTaskPreference).toHaveBeenCalled(),
    );
    await logic.cleanup();
    count.reject(new Error("offline"));
    model.reject(new Error("offline"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(backend.captureError).not.toHaveBeenCalled();
  });
});

describe("AutoTaggingManagerLogic full library backfill", () => {
  it("saves a rule without AI and starts the backfill at once", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    logic.openSaveMenu(RECT);
    logic.applyToFullLibrary();
    expect(logic.state).toMatchObject({
      saveMenuReferenceRect: null,
      isAiBackfillConfirmOpen: false,
    });
    await vi.waitFor(() =>
      expect(logic.state.fullLibraryApplyState).toBe("success"),
    );
    expect(
      backend.pageInteractions.enqueueAutoTaggingBackfill,
    ).toHaveBeenCalledExactlyOnceWith({
      rule_id: "r1",
      target: { type: "library" },
    });
    expect(logic.state.isBackfillQueueOpen).toBe(true);
  });

  it("asks first for a rule with AI, with its models and the saved model", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    logic.applyToFullLibrary();
    expect(logic.state.isAiBackfillConfirmOpen).toBe(true);
    expect(backend.autoTagging.updateRule).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(logic.state.autoTaggingModelPreference?.modelId).toBe(
        "openai:old",
      ),
    );
    expect(
      backend.settings.loadMissingProviderRuntimeModels,
    ).toHaveBeenCalledTimes(2);

    logic.confirmAiBackfill();
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        isAiBackfillConfirmOpen: false,
        isBackfillQueueOpen: true,
      }),
    );
  });

  it("keeps the count in the question until the backfill starts", async () => {
    const { logic, backend } = await setupManager();
    const enqueue = Promise.withResolvers<undefined>();
    backend.pageInteractions.enqueueAutoTaggingBackfill.mockReturnValue(
      enqueue.promise,
    );
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    logic.openSaveMenu(RECT);
    await vi.waitFor(() =>
      expect(logic.state.fullLibraryScanCountState).toBe("ready"),
    );
    logic.applyToFullLibrary();
    logic.confirmAiBackfill();
    await vi.waitFor(() =>
      expect(
        backend.pageInteractions.enqueueAutoTaggingBackfill,
      ).toHaveBeenCalledOnce(),
    );
    expect(logic.state.isAiBackfillConfirmOpen).toBe(true);
    expect(logic.getAiBackfillConfirmTitle(logic.state)).toBe(
      "This will analyse 3 items",
    );
    enqueue.resolve(undefined);
    await vi.waitFor(() =>
      expect(logic.state.isAiBackfillConfirmOpen).toBe(false),
    );
  });

  it("closes the question and starts nothing when the rule is not saved", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    logic.applyToFullLibrary();
    backend.autoTagging.updateRule.mockRejectedValue(new Error("offline"));
    logic.confirmAiBackfill();
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        isAiBackfillConfirmOpen: false,
        fullLibraryApplyState: "success",
        errorMessage: "offline",
      }),
    );
    expect(
      backend.pageInteractions.enqueueAutoTaggingBackfill,
    ).not.toHaveBeenCalled();
  });

  it("tells that the rule is saved when only the backfill fails", async () => {
    const { logic, backend } = await setupManager();
    backend.pageInteractions.enqueueAutoTaggingBackfill.mockRejectedValue(
      new Error("offline"),
    );
    logic.editRule("r1");
    logic.applyToFullLibrary();
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        fullLibraryApplyState: "error",
        fullLibraryApplyError: "offline",
        errorMessage:
          "Saved the rule, but could not apply it to your library: offline",
      }),
    );
    expect(logic.state.isBackfillQueueOpen).toBe(false);
  });

  it("starts the backfill and reports its failure also after cleanup", async () => {
    const { logic, backend } = await setupManager();
    const save = Promise.withResolvers<undefined>();
    backend.autoTagging.updateRule.mockReturnValue(save.promise);
    backend.pageInteractions.enqueueAutoTaggingBackfill.mockRejectedValue(
      new Error("offline"),
    );
    logic.editRule("r1");
    logic.applyToFullLibrary();
    await logic.cleanup();
    save.resolve(undefined);
    await vi.waitFor(() =>
      expect(reportedContexts(backend)).toEqual([
        "red: Auto-tagging full library backfill failed",
      ]),
    );
  });
});

describe("AutoTaggingManagerLogic model", () => {
  it("shows the picked model at once, saves it and keeps the saved preference", async () => {
    const { logic, backend } = await setupManager();
    const update = Promise.withResolvers<ReturnType<typeof preference>>();
    backend.aiExecutions.updateTaskPreference.mockReturnValue(update.promise);
    logic.selectAutoTaggingModel(null);
    logic.selectAutoTaggingModel("no-model");
    expect(backend.aiExecutions.updateTaskPreference).not.toHaveBeenCalled();

    logic.selectAutoTaggingModel(MODEL);
    expect(logic.state.autoTaggingModelPreference).toMatchObject({
      modelId: MODEL,
      betaEnabled: true,
    });
    await vi.waitFor(() =>
      expect(
        backend.aiExecutions.updateTaskPreference,
      ).toHaveBeenCalledExactlyOnceWith("auto_tagging", {
        connectionId: null,
        modelId: MODEL,
        betaEnabled: true,
      }),
    );
    update.resolve(preference("openai:saved"));
    await vi.waitFor(() =>
      expect(logic.state.autoTaggingModelPreference?.modelId).toBe(
        "openai:saved",
      ),
    );
  });

  it("does not replace a picked model with an older read", async () => {
    const { logic, backend } = await setupManager();
    const read = Promise.withResolvers<ReturnType<typeof preference>>();
    backend.aiExecutions.getTaskPreference.mockReturnValue(read.promise);
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    logic.applyToFullLibrary();
    logic.selectAutoTaggingModel(MODEL);
    await vi.waitFor(() =>
      expect(logic.state.modelPreferenceState).toBe("success"),
    );
    read.resolve(preference("openai:old"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(logic.state.autoTaggingModelPreference?.modelId).toBe(
      "openai:saved",
    );
  });

  it("restores the old model when the save fails, and reports it also after cleanup", async () => {
    const { logic, backend } = await setupManager();
    backend.aiExecutions.updateTaskPreference.mockRejectedValue(
      new Error("offline"),
    );
    logic.selectAutoTaggingModel(MODEL);
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        modelPreferenceState: "error",
        modelPreferenceError:
          "Could not change the auto-tagging model: offline",
        autoTaggingModelPreference: null,
      }),
    );
    logic.selectAutoTaggingModel(MODEL);
    await logic.cleanup();
    await vi.waitFor(() =>
      expect(reportedContexts(backend)).toEqual([
        "red: Auto-tagging model preference update failed",
        "red: Auto-tagging model preference update failed",
      ]),
    );
  });

  it("shows a failed read of the models or of the saved model", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
    backend.aiExecutions.getTaskPreference.mockRejectedValue(
      new Error("offline"),
    );
    logic.applyToFullLibrary();
    await vi.waitFor(() =>
      expect(logic.state.modelPreferenceError).toBe(
        "Could not load the auto-tagging model: offline",
      ),
    );
    expect(reportedContexts(backend)).toEqual([
      "red: Auto-tagging model preference load failed",
    ]);

    backend.aiExecutions.getTaskPreference.mockResolvedValue(
      preference("openai:old"),
    );
    backend.settings.refreshDeferredSettings.mockRejectedValue(
      new Error("down"),
    );
    logic.applyToFullLibrary();
    await vi.waitFor(() =>
      expect(logic.state.modelPreferenceError).toBe(
        "Could not load the available models: down",
      ),
    );
  });
});
