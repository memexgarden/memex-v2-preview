// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { buildSharedNotesReferenceKey } from "@/features/sharing/shared-notes";
import {
  buildSharedSource,
  CONTENT_ID,
  referencesWithSources,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

const user = { id: "user-1" };
const sharedKey = (sharedResourceId: string) =>
  buildSharedNotesReferenceKey({ sharedResourceId, contentId: CONTENT_ID });

/** A global cache that has the loaded notes of `CONTENT_ID`. */
function cachedNotes(cacheKey = CONTENT_ID) {
  return {
    referencesByContentEntityId: { [cacheKey]: { contentEntityIds: [] } },
    notesLoadStateByContentEntityId: { [cacheKey]: "success" },
  };
}

describe("NotesListLogic initial load", () => {
  it("loads the notes and keeps the shared sources of the references", async () => {
    const source = buildSharedSource("shared-1");
    const { logic, globalLogic } = await setupNotesListLogicTest({
      loadNotesForContentId: async () => referencesWithSources([source]),
    });

    expect(globalLogic.loadNotesForContentId.mock.calls).toEqual([
      [CONTENT_ID, true, undefined, undefined, undefined],
    ]);
    expect(
      globalLogic.loadUnsavedAnnotationSavesFromLocalStorage,
    ).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      notesLoadState: "success",
      notesLoadError: null,
      restoreUnsavedNotesState: "success",
      selectedSource: { type: "my" },
      sharedNoteSources: [source],
      sharedNoteSourcesByContentEntityId: { [CONTENT_ID]: [source] },
      sharedNoteSourcesContentEntityId: CONTENT_ID,
      sharedNoteSourcesLoadState: "success",
    });
  });

  it("loads the notes of the cached entity with the source context", async () => {
    const entity = {
      ...buildPageEntity("entity-1"),
      content_id: CONTENT_ID,
    } as ContentEntity;
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: { contentEntities: { "entity-1": entity } },
      inputs: {
        sourceContext: { sharedResourceId: " shared-1 ", publicNoteId: "n-9" },
      },
    });

    expect(globalLogic.loadNotesForContentId.mock.calls).toEqual([
      ["entity-1", true, undefined, "shared-1", "n-9"],
    ]);
    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-1",
    });
  });

  it("gives the public token only without a signed-in session", async () => {
    const signedOut = await setupNotesListLogicTest({
      inputs: { sourceContext: { publicToken: " token-1 " } },
    });
    const cachedToken = await setupNotesListLogicTest({
      globalState: { publicTokenByContentEntityId: { [CONTENT_ID]: "t-2" } },
    });
    const withSession = await setupNotesListLogicTest({
      globalState: { hasAuthSession: true },
      inputs: { sourceContext: { publicToken: "token-1" } },
    });
    const withUser = await setupNotesListLogicTest({
      globalState: {
        user,
        publicTokenByContentEntityId: { [CONTENT_ID]: "t" },
      },
    });

    expect(signedOut.globalLogic.loadNotesForContentId.mock.calls[0]?.[2]).toBe(
      "token-1",
    );
    expect(
      cachedToken.globalLogic.loadNotesForContentId.mock.calls[0]?.[2],
    ).toBe("t-2");
    expect(
      withSession.globalLogic.loadNotesForContentId.mock.calls[0]?.[2],
    ).toBeNull();
    expect(withUser.globalLogic.loadNotesForContentId.mock.calls[0]?.[2]).toBe(
      null,
    );
  });

  it("shows and logs a failed notes load", async () => {
    const error = new Error("offline");
    const { logic, logger } = await setupNotesListLogicTest({
      loadNotesForContentId: async () => {
        throw error;
      },
    });

    expect(logic.state).toMatchObject({
      notesLoadState: "error",
      notesLoadError: "offline",
    });
    expect(logger.error).toHaveBeenCalledWith("Error loading notes", { error });
  });

  it("restores loaded notes from the cache and loads only the shared sources", async () => {
    const source = buildSharedSource("shared-1");
    const { logic, globalLogic, listSharedNoteSourcesForContent } =
      await setupNotesListLogicTest({
        globalState: {
          user,
          contentEntities: {
            [CONTENT_ID]: {
              ...buildPageEntity(CONTENT_ID),
              external_id: " ext-1 ",
            } as ContentEntity,
          },
          ...cachedNotes(),
        },
        listSharedNoteSourcesForContent: async () => ({ sources: [source] }),
      });

    expect(globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
    expect(listSharedNoteSourcesForContent.mock.calls).toEqual([
      [{ contentId: CONTENT_ID, externalId: "ext-1" }],
    ]);
    expect(logic.state).toMatchObject({
      sharedNoteSources: [source],
      sharedNoteSourcesLoadState: "success",
      notesLoadState: "pristine",
    });
  });

  it("restores the notes of a shared source from the cache", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: {
        referencesByContentEntityId: {
          [CONTENT_ID]: { contentEntityIds: [] },
        },
        notesLoadStateByContentEntityId: { [sharedKey("shared-1")]: "success" },
      },
      inputs: { sourceContext: { sharedResourceId: "shared-1" } },
    });

    expect(globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
    expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success");
  });

  it("loads the notes again when the cache cannot answer", async () => {
    const forced = await setupNotesListLogicTest({
      globalState: cachedNotes(),
      inputs: { forceLoadRequestKey: 1 },
    });
    const annotation = await setupNotesListLogicTest({
      globalState: {
        ...cachedNotes(),
        contentEntities: {
          [CONTENT_ID]: buildAnnotationEntity(CONTENT_ID, "Note"),
        },
      },
    });
    const publicToken = await setupNotesListLogicTest({
      globalState: cachedNotes(),
      inputs: { sourceContext: { publicToken: "token-1" } },
    });
    const notLoaded = await setupNotesListLogicTest({
      globalState: {
        referencesByContentEntityId: { [CONTENT_ID]: { contentEntityIds: [] } },
      },
    });
    const noReferences = await setupNotesListLogicTest({
      globalState: {
        notesLoadStateByContentEntityId: { [CONTENT_ID]: "success" },
      },
    });

    for (const { globalLogic } of [
      forced,
      annotation,
      publicToken,
      notLoaded,
      noReferences,
    ]) {
      expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(1);
    }
    expect(forced.globalLogic.loadNotesForContentId.mock.calls[0]?.[1]).toBe(
      true,
    );
  });

  it("finds the page references under the external id of the content", async () => {
    const { globalLogic } = await setupNotesListLogicTest({
      globalState: {
        contentEntities: {
          [CONTENT_ID]: {
            ...buildPageEntity(CONTENT_ID),
            external_id: "ext-1",
          } as ContentEntity,
        },
        referencesByContentEntityId: { "ext-1": { contentEntityIds: [] } },
        notesLoadStateByContentEntityId: { [CONTENT_ID]: "success" },
      },
    });

    expect(globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
  });

  it("loads the notes again when the content input changes", async () => {
    const { logic, globalLogic, initialInputs } =
      await setupNotesListLogicTest();

    logic.receiveInputs({ ...initialInputs, contentEntityId: "content-2" });
    await expect
      .poll(() => globalLogic.loadNotesForContentId.mock.calls.length)
      .toBe(2);
    expect(globalLogic.loadNotesForContentId.mock.calls[1]?.[0]).toBe(
      "content-2",
    );
  });
});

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

    expect(listSharedNoteSourcesForContent.mock.calls).toEqual([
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

describe("NotesListLogic source selection", () => {
  it("loads the notes of a selected shared source", async () => {
    const source = buildSharedSource("shared-2");
    const { logic, globalLogic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { publicNoteId: "n-1" } },
    });
    globalLogic.loadNotesForContentId.mockResolvedValue(
      referencesWithSources([source]),
    );

    await logic.selectSharedNoteSource("shared-2");

    expect(globalLogic.loadNotesForContentId.mock.calls[1]).toEqual([
      CONTENT_ID,
      true,
      undefined,
      "shared-2",
      "n-1",
    ]);
    expect(logic.state).toMatchObject({
      selectedSource: { type: "sharedResource", sharedResourceId: "shared-2" },
      selectedSharedSourceNotesLoadState: "success",
      isSourceDropdownOpen: false,
      sharedNoteSources: [source],
    });
  });

  it("uses the cached notes of a selected shared source", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: {
        notesLoadStateByContentEntityId: { [sharedKey("shared-2")]: "success" },
      },
    });

    await logic.selectSharedNoteSource("shared-2");

    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(1);
    expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success");
  });

  it("loads the notes of a shared source with empty cached references", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: {
        referencesByContentEntityId: {
          [sharedKey("shared-2")]: { contentEntityIds: [] },
        },
      },
    });

    await logic.selectSharedNoteSource("shared-2");

    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(2);
  });

  it("shows and logs a failed shared notes load", async () => {
    const error = new Error("gone");
    const { logic, globalLogic, logger } = await setupNotesListLogicTest();
    globalLogic.loadNotesForContentId.mockRejectedValue(error);

    await logic.selectSharedNoteSource("shared-2");

    expect(logic.state).toMatchObject({
      selectedSharedSourceNotesLoadState: "error",
      selectedSharedSourceNotesLoadError: "gone",
    });
    expect(logger.error).toHaveBeenCalledWith("Error loading shared notes", {
      error,
    });
  });

  it("uses cached notes of the user when my notes are selected", async () => {
    const note = buildAnnotationEntity("note-1", "Mine", { user_id: "user-1" });
    const fromLoadState = await setupNotesListLogicTest({
      globalState: { user },
    });
    fromLoadState.globalState.notesLoadStateByContentEntityId[CONTENT_ID] =
      "success";
    const fromReferences = await setupNotesListLogicTest({
      globalState: { user, contentEntities: { "note-1": note } },
    });
    fromReferences.globalState.referencesByContentEntityId[CONTENT_ID] = {
      contentEntityIds: [{ id: "note-1" }],
    };
    const fromSharedReferences = await setupNotesListLogicTest({
      globalState: { user, contentEntities: { "note-1": note } },
    });
    fromSharedReferences.globalState.referencesByContentEntityId[
      sharedKey("shared-1")
    ] = { contentEntityIds: [{ id: "note-1" }] };

    for (const test of [fromLoadState, fromReferences, fromSharedReferences]) {
      await test.logic.selectMyNotes();
      expect(test.globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(1);
      expect(test.logic.state.selectedSource).toEqual({ type: "my" });
    }
  });

  it("loads my notes when no cached note of the content is of the user", async () => {
    const otherNote = buildAnnotationEntity("note-1", "Other", {
      user_id: "user-2",
    });
    const myNote = buildAnnotationEntity("note-2", "Mine", {
      user_id: "user-1",
    });
    const { logic, globalLogic, globalState } = await setupNotesListLogicTest({
      globalState: {
        user,
        contentEntities: { "note-1": otherNote, "note-2": myNote },
      },
    });
    globalState.referencesByContentEntityId[CONTENT_ID] = {
      contentEntityIds: [{ id: "note-1" }],
    };
    globalState.referencesByContentEntityId["shared:shared-1:other"] = {
      contentEntityIds: [{ id: "note-2" }],
    };
    globalState.referencesByContentEntityId[`other:${CONTENT_ID}`] = {
      contentEntityIds: [{ id: "note-2" }],
    };

    await logic.selectMyNotes();

    expect(globalLogic.loadNotesForContentId.mock.calls[1]?.[1]).toBe(true);
  });

  it("loads my notes without a user also when the cache has notes", async () => {
    const { logic, globalLogic, globalState } = await setupNotesListLogicTest();
    globalState.notesLoadStateByContentEntityId[CONTENT_ID] = "success";

    await logic.selectMyNotes();

    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(2);
  });

  it("loads my replies of an annotation without force", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      globalState: {
        contentEntities: {
          [CONTENT_ID]: buildAnnotationEntity(CONTENT_ID, "Note"),
        },
      },
    });

    await logic.selectMyNotes();

    expect(globalLogic.loadNotesForContentId.mock.calls[1]?.[1]).toBe(false);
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
    ];

    await logic.loadCollaborativeAuthorProfiles([]);
    await logic.loadCollaborativeAuthorProfiles(notes);
    await logic.loadCollaborativeAuthorProfiles(notes.toReversed());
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
