// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { setupNotesListViewLogicTest } from "./test-notes-list-view-logic";

const nextFrame = () =>
  new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

function revealed(params: {
  notesRenderModelKey: string;
  notesLoadState?: string;
  isNotesRenderModelReady?: boolean;
}) {
  return {
    isNotesRenderModelReady: params.isNotesRenderModelReady ?? true,
    notesRenderModelKey: params.notesRenderModelKey,
    notesLoadState: params.notesLoadState ?? "success",
    selectedNotesSourceLoadIntentKey: `intent-${params.notesRenderModelKey}`,
  };
}

describe("NotesListViewLogic notes render model", () => {
  it("shows a new notes render model after the next frame", async () => {
    const { logic } = await setupNotesListViewLogicTest();

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    expect(logic.state.notesRenderModelReadyKey).toBeNull();
    await nextFrame();

    expect(logic.state.notesRenderModelReadyKey).toBe("model-1");
  });

  it("does not show the model when its frame is canceled", async () => {
    const { logic } = await setupNotesListViewLogicTest();

    const cancel = logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    cancel();
    await nextFrame();

    expect(logic.state.notesRenderModelReadyKey).toBeNull();
  });

  it("keeps the shown notes when only their load state changes", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    await nextFrame();

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-2",
      notesRenderKey: "notes-1",
    });

    expect(logic.state.notesRenderModelReadyKey).toBe("model-2");
  });

  it("waits a frame for the shown notes after their ready key was cleared", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    await nextFrame();
    logic.setNotesRenderModelReadyKey(null);

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-2",
      notesRenderKey: "notes-1",
    });

    expect(logic.state.notesRenderModelReadyKey).toBeNull();
  });

  it("waits a frame again for other notes", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    await nextFrame();

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-2",
      notesRenderKey: "notes-2",
    });

    expect(logic.state.notesRenderModelReadyKey).toBeNull();
    await nextFrame();
    expect(logic.state.notesRenderModelReadyKey).toBe("model-2");
  });

  it("shows a revealed model at once when it comes back", async () => {
    const { logic } = await setupNotesListViewLogicTest();
    logic.markNotesRenderModelRevealed(
      revealed({ notesRenderModelKey: "model-1" }),
    );
    expect(logic.state.lastRevealedNotesSourceLoadIntentKey).toBe(
      "intent-model-1",
    );

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });

    expect(logic.state.notesRenderModelReadyKey).toBe("model-1");
  });

  it.each([
    { label: "is not ready", params: { isNotesRenderModelReady: false } },
    { label: "still loads", params: { notesLoadState: "running" } },
  ])("does not reveal a model that $label", async ({ params }) => {
    const { logic } = await setupNotesListViewLogicTest();

    logic.markNotesRenderModelRevealed(
      revealed({ notesRenderModelKey: "model-1", ...params }),
    );
    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });

    expect(logic.state.lastRevealedNotesSourceLoadIntentKey).toBeNull();
    expect(logic.state.notesRenderModelReadyKey).toBeNull();
  });

  it("reveals a model whose load failed", async () => {
    const { logic } = await setupNotesListViewLogicTest();

    logic.markNotesRenderModelRevealed(
      revealed({ notesRenderModelKey: "model-1", notesLoadState: "error" }),
    );

    expect(logic.state.lastRevealedNotesSourceLoadIntentKey).toBe(
      "intent-model-1",
    );
  });

  it("does not show a model without a window", async () => {
    const { logic } = await setupNotesListViewLogicTest({
      inputs: { browserWindow: null },
    });

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    await nextFrame();

    expect(logic.state.notesRenderModelReadyKey).toBeNull();
  });

  it("uses a timeout in a window without animation frames", async () => {
    const timerWindow = {
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
    } as unknown as Window;
    const { logic } = await setupNotesListViewLogicTest({
      inputs: { browserWindow: timerWindow },
    });

    logic.syncNotesRenderModel({
      notesRenderModelKey: "model-1",
      notesRenderKey: "notes-1",
    });
    expect(logic.state.notesRenderModelReadyKey).toBeNull();
    await nextTask();
    expect(logic.state.notesRenderModelReadyKey).toBe("model-1");

    const cancel = logic.syncNotesRenderModel({
      notesRenderModelKey: "model-2",
      notesRenderKey: "notes-2",
    });
    cancel();
    await nextTask();
    expect(logic.state.notesRenderModelReadyKey).toBeNull();
  });
});
