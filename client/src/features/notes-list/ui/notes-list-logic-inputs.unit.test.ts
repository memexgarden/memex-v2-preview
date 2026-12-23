// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  buildSharedSource,
  CONTENT_ID,
  referencesWithSources,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

const source = buildSharedSource("shared-1");

describe("NotesListLogic initial state", () => {
  it("starts with the source of the source context and the replies", async () => {
    const { logic } = await setupNotesListLogicTest({
      skipInitialize: true,
      inputs: { sourceContext: { sharedResourceId: " shared-1 " } },
    });

    expect(logic.state).toMatchObject({
      selectedSource: { type: "sharedResource", sharedResourceId: "shared-1" },
      annotationRelatedAnnotationsFilter: "replies",
      notesLoadState: "pristine",
    });
  });
});

describe("NotesListLogic input changes", () => {
  it("loads the notes again for a new forced load request", async () => {
    const { logic, globalLogic, initialInputs } =
      await setupNotesListLogicTest();

    logic.receiveInputs({ ...initialInputs, forceLoadRequestKey: 2 });

    await expect
      .poll(() => globalLogic.loadNotesForContentId.mock.calls.length)
      .toBe(2);
    expect(globalLogic.loadNotesForContentId.mock.calls[1]?.[1]).toBe(true);
  });

  it("keeps the notes and source when the shared source context goes away", async () => {
    const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest(
      { inputs: { sourceContext: { sharedResourceId: "shared-1" } } },
    );

    logic.receiveInputs({ ...initialInputs, sourceContext: {} });

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-1",
    });
    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(1);
  });

  it("loads the notes again for a new public note without a shared source", async () => {
    const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest(
      {
        inputs: { sourceContext: { sharedResourceId: "", publicNoteId: "a" } },
      },
    );

    logic.receiveInputs({
      ...initialInputs,
      sourceContext: { publicNoteId: "b" },
    });

    await expect
      .poll(() => globalLogic.loadNotesForContentId.mock.calls.length)
      .toBe(2);
    expect(globalLogic.loadNotesForContentId.mock.calls[1]?.[4]).toBe("b");
  });
});

describe("NotesListLogic content state", () => {
  it("resets the content state and uses the cached sources of each content", async () => {
    const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest(
      { loadNotesForContentId: async () => referencesWithSources([source]) },
    );
    globalLogic.loadNotesForContentId.mockImplementation(
      () => new Promise(() => {}),
    );
    logic.setSourceDropdownOpen(true);
    logic.setExportDropdownOpen(true);
    await logic.retryUnsavedNotes(["note-1"]);

    logic.receiveInputs({ ...initialInputs, contentEntityId: "content-2" });

    expect(logic.state).toMatchObject({
      isSourceDropdownOpen: false,
      isExportDropdownOpen: false,
      unsavedNotesRetryState: "pristine",
      sharedNoteSources: [],
      sharedNoteSourcesContentEntityId: null,
      sharedNoteSourcesLoadState: "pristine",
    });
    expect(logic.state.succeededUnsavedNoteRetryIds).toEqual({});

    logic.receiveInputs(initialInputs);

    expect(logic.state).toMatchObject({
      sharedNoteSources: [source],
      sharedNoteSourcesContentEntityId: CONTENT_ID,
    });
  });

  it("keeps the shared sources of an annotation when its replies load again", async () => {
    const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest(
      {
        globalState: {
          contentEntities: {
            [CONTENT_ID]: buildAnnotationEntity(CONTENT_ID, "Note"),
          },
        },
        loadNotesForContentId: async () => referencesWithSources([source]),
      },
    );
    globalLogic.loadNotesForContentId.mockImplementation(
      () => new Promise(() => {}),
    );

    logic.receiveInputs({ ...initialInputs, forceLoadRequestKey: 2 });

    expect(logic.state).toMatchObject({
      sharedNoteSources: [source],
      sharedNoteSourcesContentEntityId: null,
    });
  });

  it("marks no source load as done for cached notes without shared sources", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: {
        contentEntities: { [CONTENT_ID]: buildPageEntity(CONTENT_ID) },
        referencesByContentEntityId: { [CONTENT_ID]: { contentEntityIds: [] } },
        notesLoadStateByContentEntityId: { [CONTENT_ID]: "success" },
      },
    });

    expect(globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
    expect(logic.state).toMatchObject({
      sharedNoteSourcesLoadState: "pristine",
      selectedSharedSourceNotesLoadState: "pristine",
    });
  });
});
