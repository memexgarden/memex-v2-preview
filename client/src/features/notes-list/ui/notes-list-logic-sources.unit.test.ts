// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { buildAnnotationEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { buildSharedNotesReferenceKey } from "@/features/sharing/types";
import {
  buildSharedSource,
  CONTENT_ID,
  referencesWithSources,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

const user = { id: "user-1" };
const sharedKey = (sharedResourceId: string) =>
  buildSharedNotesReferenceKey({ sharedResourceId, contentId: CONTENT_ID });

describe("NotesListLogic shared note sources", () => {
  it("loads no shared sources without a user", async () => {
    const { logic, listSharedNoteSourcesForContent } =
      await setupNotesListLogicTest();

    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(listSharedNoteSourcesForContent).not.toHaveBeenCalled();
  });

  it("loads no shared sources for an annotation", async () => {
    const { logic, listSharedNoteSourcesForContent } =
      await setupNotesListLogicTest({
        globalState: {
          user,
          contentEntities: {
            [CONTENT_ID]: buildAnnotationEntity(CONTENT_ID, "Note"),
          },
        },
      });

    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(listSharedNoteSourcesForContent).not.toHaveBeenCalled();
  });

  it("adds the loaded shared sources to the sources of the notes load", async () => {
    const first = buildSharedSource("shared-1");
    const second = buildSharedSource("shared-2");
    const { logic, listSharedNoteSourcesForContent } =
      await setupNotesListLogicTest({
        globalState: { user },
        loadNotesForContentId: async () => referencesWithSources([first]),
      });
    listSharedNoteSourcesForContent.mockResolvedValue({ sources: [second] });

    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(listSharedNoteSourcesForContent.mock.calls).toStrictEqual([
      [{ contentId: CONTENT_ID }],
    ]);
    expect(logic.state.sharedNoteSources).toEqual([first, second]);
    expect(logic.state.sharedNoteSourcesByContentEntityId).toEqual({
      [CONTENT_ID]: [first, second],
    });
  });

  it("shows and logs a failed shared source load", async () => {
    const error = new Error("denied");
    const { logic, listSharedNoteSourcesForContent, logger } =
      await setupNotesListLogicTest({ globalState: { user } });
    listSharedNoteSourcesForContent.mockRejectedValue(error);

    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(logic.state).toMatchObject({
      sharedNoteSourcesLoadState: "error",
      sharedNoteSourcesLoadError: "denied",
    });
    expect(logger.error).toHaveBeenCalledWith(
      "Error loading shared note sources",
      { error },
    );
  });

  it("selects the newest shared source of a public token once", async () => {
    const older = buildSharedSource("shared-1", {
      currentUserGrantCreatedAt: "2026-12-19T08:00:00.000Z",
    });
    const newer = buildSharedSource("shared-2", {
      currentUserGrantCreatedAt: "2026-12-21T08:00:00.000Z",
    });
    const { logic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { publicToken: "token-1" } },
      loadNotesForContentId: async () => referencesWithSources([older, newer]),
    });

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-2",
    });

    await logic.selectMyNotes();

    expect(logic.state.selectedSource).toEqual({ type: "my" });
  });

  it("keeps the shared source of the source context", async () => {
    const { logic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-9" } },
      loadNotesForContentId: async () =>
        referencesWithSources([buildSharedSource("shared-1")]),
    });

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-9",
    });
    expect(logic.state.selectedSharedSourceNotesLoadState).toBe("pristine");
  });

  it("selects my notes when the selected shared source is gone", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest();
    globalLogic.loadNotesForContentId.mockResolvedValue(
      referencesWithSources([buildSharedSource("shared-1")]),
    );

    await logic.selectSharedNoteSource("shared-gone");

    expect(logic.state.selectedSource).toEqual({ type: "my" });
  });

  it("keeps a selected shared source that has cached notes", async () => {
    const { logic, globalLogic, globalState } = await setupNotesListLogicTest();
    globalLogic.loadNotesForContentId.mockImplementation(async () => {
      globalState.referencesByContentEntityId[sharedKey("shared-5")] = {
        contentEntityIds: [{ id: "note-1" }],
      };
      return referencesWithSources([buildSharedSource("shared-1")]);
    });

    await logic.selectSharedNoteSource("shared-5");

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-5",
    });
  });
});

describe("NotesListLogic shared source updates", () => {
  const older = buildSharedSource("shared-1", {
    currentUserGrantCreatedAt: "2026-12-19T08:00:00.000Z",
  });
  const newer = buildSharedSource("shared-2", {
    currentUserGrantCreatedAt: "2026-12-21T08:00:00.000Z",
  });

  it("keeps no shared sources of a notes load without sources", async () => {
    const { logic } = await setupNotesListLogicTest();

    expect(logic.state).toMatchObject({
      sharedNoteSources: [],
      sharedNoteSourcesLoadState: "pristine",
    });
    expect(logic.state.sharedNoteSourcesByContentEntityId).toEqual({});
  });

  it("keeps the shared sources of an annotation out of the content cache", async () => {
    const { logic } = await setupNotesListLogicTest({
      globalState: {
        contentEntities: {
          [CONTENT_ID]: buildAnnotationEntity(CONTENT_ID, "Note"),
        },
      },
      loadNotesForContentId: async () => referencesWithSources([older]),
    });

    expect(logic.state).toMatchObject({
      sharedNoteSources: [older],
      sharedNoteSourcesContentEntityId: null,
    });
    expect(logic.state.sharedNoteSourcesByContentEntityId).toEqual({});
  });

  it("keeps the empty shared source list of a refresh", async () => {
    const { logic } = await setupNotesListLogicTest({ globalState: { user } });

    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(logic.state).toMatchObject({
      sharedNoteSources: [],
      sharedNoteSourcesByContentEntityId: { [CONTENT_ID]: [] },
      sharedNoteSourcesContentEntityId: null,
      sharedNoteSourcesLoadState: "success",
    });
  });

  it("adds the shared sources of a later notes load", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      loadNotesForContentId: async () => referencesWithSources([older]),
    });
    globalLogic.loadNotesForContentId.mockResolvedValue(
      referencesWithSources([newer]),
    );

    await logic.selectSharedNoteSource("shared-2");

    expect(logic.state.sharedNoteSources).toEqual([older, newer]);
  });

  it("keeps the source that the reader selects instead of the one of the source context", async () => {
    const { logic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-9" } },
      loadNotesForContentId: async () => referencesWithSources([older]),
    });

    await logic.selectSharedNoteSource("shared-1");

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-1",
    });
  });

  it("keeps my notes that the reader chose after a notes load", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-1" } },
      loadNotesForContentId: async () => referencesWithSources([older]),
    });
    const loads = globalLogic.loadNotesForContentId.mock.calls.length;

    await logic.selectMyNotes();

    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(loads + 1);
    expect(logic.state.selectedSource).toEqual({ type: "my" });
  });

  it("selects the newest source of a public token again after the token returns", async () => {
    const { logic, initialInputs } = await setupNotesListLogicTest({
      inputs: { sourceContext: { publicToken: "token-1" } },
      loadNotesForContentId: async () => referencesWithSources([older, newer]),
    });

    logic.receiveInputs({ ...initialInputs, sourceContext: {} });
    await expect.poll(() => logic.state.selectedSource.type).toBe("my");
    await expect.poll(() => logic.state.notesLoadState).toBe("success");
    logic.receiveInputs(initialInputs);

    await expect
      .poll(() => logic.state.selectedSource)
      .toEqual({ type: "sharedResource", sharedResourceId: "shared-2" });
  });

  it("keeps a selected source of a public token before the first sources", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { publicToken: "token-1" } },
    });
    globalLogic.loadNotesForContentId.mockResolvedValue(
      referencesWithSources([older, newer]),
    );

    await logic.selectSharedNoteSource("shared-1");

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-1",
    });
  });

  it("selects the newest source of a public token only when sources exist", async () => {
    const { logic, listSharedNoteSourcesForContent } =
      await setupNotesListLogicTest({
        globalState: { user },
        inputs: { sourceContext: { publicToken: "token-1" } },
      });

    await logic.refreshSharedNoteSourcesForCurrentContent();
    listSharedNoteSourcesForContent.mockResolvedValue({
      sources: [older, newer],
    });
    await logic.refreshSharedNoteSourcesForCurrentContent();

    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-2",
    });
  });
});

describe("NotesListLogic author profiles", () => {
  it("loads each set of author profiles once and again after a failure", async () => {
    const error = new Error("offline");
    const { logic, globalLogic, logger } = await setupNotesListLogicTest();
    const notes = [
      buildAnnotationEntity("note-1", "A", { user_id: "user-2" }),
      buildAnnotationEntity("note-2", "B", { user_id: "user-1" }),
      buildAnnotationEntity("note-3", "C", { user_id: "user-2" }),
      buildAnnotationEntity("note-4", "D"),
      buildAnnotationEntity("note-5", "E", { user_id: "" }),
    ];

    await logic.loadCollaborativeAuthorProfiles([]);
    await logic.loadCollaborativeAuthorProfiles(notes);
    await logic.loadCollaborativeAuthorProfiles([notes[1]!, notes[0]!]);
    expect(globalLogic.loadPublicUserProfilesByIds.mock.calls).toEqual([
      [["user-2", "user-1"]],
    ]);

    globalLogic.loadPublicUserProfilesByIds.mockRejectedValueOnce(error);
    await logic.loadCollaborativeAuthorProfiles(notes.slice(0, 1));
    await logic.loadCollaborativeAuthorProfiles(notes.slice(0, 1));

    expect(globalLogic.loadPublicUserProfilesByIds).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledWith(
      "Error loading annotation author profiles",
      { error },
    );
  });
  it("logs no failed author profile load after the notes list closes", async () => {
    const { logic, globalLogic, logger } = await setupNotesListLogicTest();
    let failLoad = (_error: Error) => {};
    globalLogic.loadPublicUserProfilesByIds.mockImplementation(
      () => new Promise<void>((_resolve, reject) => (failLoad = reject)),
    );

    const loading = logic.loadCollaborativeAuthorProfiles([
      buildAnnotationEntity("note-1", "A", { user_id: "user-2" }),
    ]);
    await logic.cleanup();
    failLoad(new Error("offline"));
    await loading;

    expect(logger.error).not.toHaveBeenCalled();
  });
});
