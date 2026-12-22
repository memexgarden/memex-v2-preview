// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import { NotesListSyncLogic } from "../notes-list-sync-logic";
import type { NotesListViewLogicProps } from "../utils/notes-list-view-state";
import {
  CONTENT_ID,
  setupNotesListViewLogicTest,
} from "./test-notes-list-view-logic";

type SyncInputs = ConstructorParameters<
  typeof NotesListSyncLogic
>[0]["initialInputs"];

/** The view and the sync of a notes list that start together. */
async function setupNotesListSyncTest(options?: {
  view?: Partial<NotesListViewLogicProps>;
  inputs?: Partial<SyncInputs>;
}) {
  const { logic: view, initialInputs: viewInputs } =
    await setupNotesListViewLogicTest({
      skipInitialize: true,
      inputs: options?.view,
    });
  const loadCollaborativeAuthorProfiles = vi.fn(async () => undefined);
  const inputs: SyncInputs = {
    isAnnotationRepliesMode: false,
    notesRenderModelKey: "content-1:my:success",
    notesRenderKey: "content-1:my",
    isNotesRenderModelReady: false,
    notesLoadState: "success",
    selectedNotesSourceLoadIntentKey: "content-1:my:default",
    notes: [],
    noteAuthorHydrationKey: "",
    view,
    getSharedNoteSourceContext: (sharedResourceId) => ({ sharedResourceId }),
    loadCollaborativeAuthorProfiles,
    ...options?.inputs,
  };
  const sync = new NotesListSyncLogic({
    viewOwner: view,
    notesOwner: {},
    initialInputs: inputs,
  });
  onTestFinished(() => sync.cleanup());
  await Promise.all([view.initialize(), sync.initialize()]);
  return { view, sync, inputs, viewInputs, loadCollaborativeAuthorProfiles };
}

const entitiesView = (
  search: NotesListViewLogicProps["namedEntityAssociationsSearch"],
): Partial<NotesListViewLogicProps> => ({
  initialSidebarSection: "namedEntities",
  canUseNamedEntityIndexing: true,
  hasAuthSession: true,
  resolvedContentEntity: {
    id: CONTENT_ID,
    type: "web",
  } as NotesListViewLogicProps["resolvedContentEntity"],
  namedEntityAssociationsSearch: search,
});

describe("The entities section of a notes list that does not offer it", () => {
  it("loads the entities of the first section and then shows the notes", async () => {
    const enrichSearchResultsRelatedContent = vi.fn(async () => ({}) as never);
    const { view } = await setupNotesListSyncTest({
      view: {
        ...entitiesView({ enrichSearchResultsRelatedContent }),
        shouldShowNamedEntitiesOption: false,
      },
    });

    expect(enrichSearchResultsRelatedContent).toHaveBeenCalledTimes(1);
    expect(view.state.selectedSidebarSection).toBe("notes");
  });

  it("stays in the section until the list offers it no longer", async () => {
    const { view, viewInputs } = await setupNotesListSyncTest({
      view: entitiesView({
        enrichSearchResultsRelatedContent: async () => ({}) as never,
      }),
    });
    expect(view.state.selectedSidebarSection).toBe("namedEntities");

    view.receiveInputs({ ...viewInputs, shouldShowNamedEntitiesOption: false });

    expect(view.state.selectedSidebarSection).toBe("notes");
  });
});

describe("NotesListSyncLogic", () => {
  it("tells the parent about each selected source once", async () => {
    const onSourceContextChange = vi.fn();
    const { sync, inputs } = await setupNotesListSyncTest({
      inputs: { onSourceContextChange },
    });
    sync.receiveInputs({ ...inputs, selectedSharedSource: {} });
    sync.receiveInputs({ ...inputs, selectedSharedResourceId: "shared-1" });

    expect(onSourceContextChange.mock.calls).toEqual([
      [undefined],
      [{ sharedResourceId: "shared-1" }],
    ]);
  });

  it("loads the author profiles when the notes change", async () => {
    const notes = [{ id: "note-1" } as AnnotationEntity];
    const { sync, inputs, loadCollaborativeAuthorProfiles } =
      await setupNotesListSyncTest();
    sync.receiveInputs({ ...inputs, notes });
    sync.receiveInputs({ ...inputs, notes, noteAuthorHydrationKey: "note-1:" });

    expect(loadCollaborativeAuthorProfiles.mock.calls).toEqual([[[]], [notes]]);
  });
});

describe("The notes that the list reveals", () => {
  const shown = { notesRenderModelReadyKey: "content-1:my:success" };

  it("marks the notes only after an update that shows them", async () => {
    const { view, sync, inputs } = await setupNotesListSyncTest();
    await expect.poll(() => view.state).toMatchObject(shown);
    expect(view.state.lastRevealedNotesSourceLoadIntentKey).toBeNull();

    sync.receiveInputs({ ...inputs, isNotesRenderModelReady: true });

    expect(view.state.lastRevealedNotesSourceLoadIntentKey).toBe(
      "content-1:my:default",
    );
  });

  it("shows no notes of a list that closes before the next frame", async () => {
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame");
    onTestFinished(() => cancelFrame.mockRestore());
    const { view, sync } = await setupNotesListSyncTest();
    const frameCount = cancelFrame.mock.calls.length;

    await sync.cleanup();

    expect(cancelFrame.mock.calls.length).toBe(frameCount + 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.state.notesRenderModelReadyKey).toBeNull();
  });
});
