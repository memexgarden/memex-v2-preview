// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { NamedEntityAssociation } from "@app/common/features/named-entities/types";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import type { NotesListViewLogicProps } from "../utils/notes-list-view-state";
import {
  CONTENT_ID,
  setupNotesListViewLogicTest,
} from "./test-notes-list-view-logic";

const association: NamedEntityAssociation = {
  namedEntity: {
    id: "entity-1",
    canonicalName: "Ada Lovelace",
    normalizedName: "ada lovelace",
    kind: "person",
  },
  extractionCertainty: "likely",
  evidenceCount: 3,
};

type EntitySearch = NotesListViewLogicProps["namedEntityAssociationsSearch"];
type EntitySearchParams = Parameters<
  EntitySearch["enrichSearchResultsRelatedContent"]
>[0];

function entitySearch(
  respond: (
    params: EntitySearchParams,
  ) => Promise<NamedEntityAssociation[] | undefined>,
) {
  const calls: EntitySearchParams[] = [];
  const search: EntitySearch = {
    enrichSearchResultsRelatedContent: async (params) => {
      calls.push(params);
      const associations = await respond(params);
      return {
        extraEntities: [],
        referencesByContentEntityId: {},
        annotationEntities: [],
        referencedEntities: [],
        referencedTags: [],
        noteEntitiesByResultId: {},
        namedEntitiesByResultId: associations
          ? { [params.results[0]!.id]: associations }
          : undefined,
      };
    },
  };
  return { search, calls };
}

const entity = buildPageEntity(CONTENT_ID);

function entityInputs(search: EntitySearch): Partial<NotesListViewLogicProps> {
  return {
    canUseNamedEntityIndexing: true,
    hasAuthSession: true,
    resolvedContentEntity: entity,
    namedEntityAssociationsSearch: search,
  };
}

describe("NotesListViewLogic initial state", () => {
  it("starts with the sidebar section, composer and header of the inputs", async () => {
    const { logic } = await setupNotesListViewLogicTest({
      inputs: {
        initialNewNoteContentPresent: true,
        initialSidebarSection: "namedEntities",
        dashboardViewType: "mobilePhone",
      },
    });

    expect(logic.state).toEqual({
      shareState: "idle",
      shareError: null,
      isShareDropdownOpen: false,
      shareLink: null,
      shareGrants: [],
      isShareInviteCopied: false,
      isShareInviteRoleMenuOpen: false,
      shareInviteRoleButtonElement: null,
      sourceDropdownButtonElement: null,
      exportButtonElement: null,
      shareButtonElement: null,
      isSharePermissionSaving: false,
      isShareDisplayNameGateOpen: false,
      sharePermission: "read",
      shareTitleInput: "",
      isShareTitleSaving: false,
      removingGrantUserId: null,
      isAnonymousDisplayNameGateOpen: false,
      hasNewNoteComposerActivated: true,
      isNewNoteEditorInitialDisplayReady: true,
      expandedNewlySavedNoteIds: [],
      referenceSearchRequest: null,
      selectedSidebarSection: "namedEntities",
      loadedNamedEntityAssociationsByContentId: {},
      namedEntityAssociationsLoadState: "pristine",
      namedEntityAssociationsLoadError: null,
      notesRenderModelReadyKey: null,
      lastRevealedNotesSourceLoadIntentKey: null,
      useCompactHeaderActions: true,
    });
  });

  it("starts on the notes section with a closed composer by default", async () => {
    const { logic } = await setupNotesListViewLogicTest();

    expect(logic.state).toMatchObject({
      hasNewNoteComposerActivated: false,
      isNewNoteEditorInitialDisplayReady: true,
      selectedSidebarSection: "notes",
      useCompactHeaderActions: false,
    });
  });
});

describe("NotesListViewLogic named entities", () => {
  it("loads the named entities of the content once when the Entities tab opens", async () => {
    const { search, calls } = entitySearch(async () => [association]);
    const { logic } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });
    expect(calls).toEqual([]);

    logic.setSelectedSidebarSection("namedEntities");
    expect(logic.state.namedEntityAssociationsLoadState).toBe("running");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("success");
    logic.setSelectedSidebarSection("notes");
    logic.setSelectedSidebarSection("namedEntities");

    expect(calls).toEqual([{ results: [entity], includeNamedEntities: true }]);
    expect(logic.state.loadedNamedEntityAssociationsByContentId).toEqual({
      [CONTENT_ID]: [association],
    });
  });

  it("starts no second load while the first load of the content runs", async () => {
    const answer = Promise.withResolvers<undefined>();
    const { search, calls } = entitySearch(() => answer.promise);
    const { logic } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });

    logic.setSelectedSidebarSection("namedEntities");
    logic.syncInitialSidebarSection();
    logic.setSelectedSidebarSection("namedEntities");
    answer.resolve(undefined);
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("success");

    expect(calls).toHaveLength(1);
    expect(logic.state.loadedNamedEntityAssociationsByContentId).toEqual({
      [CONTENT_ID]: [],
    });
  });

  it.each([
    { label: "without a session", inputs: { hasAuthSession: false } },
    { label: "without indexing", inputs: { canUseNamedEntityIndexing: false } },
    {
      label: "with entities from the parent",
      inputs: { providedNamedEntityAssociations: [] },
    },
    {
      label: "without the content entity",
      inputs: { resolvedContentEntity: undefined },
    },
  ])("does not load named entities $label", async ({ inputs }) => {
    const { search, calls } = entitySearch(async () => [association]);
    const { logic } = await setupNotesListViewLogicTest({
      inputs: { ...entityInputs(search), ...inputs },
    });

    logic.setSelectedSidebarSection("namedEntities");

    expect(calls).toEqual([]);
    expect(logic.state.namedEntityAssociationsLoadState).toBe("pristine");
  });

  it("shows and reports a failed named entity load", async () => {
    const failure = new Error("Search worker stopped");
    const { search } = entitySearch(async () => {
      throw failure;
    });
    const { logic, capturedErrors } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });

    logic.setSelectedSidebarSection("namedEntities");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("error");

    expect(logic.state.namedEntityAssociationsLoadError).toBe(
      "Could not load the entities. Open the tab again to retry.",
    );
    await expect
      .poll(() => capturedErrors)
      .toEqual([
        {
          type: "captureError",
          error: expect.objectContaining({ message: "Search worker stopped" }),
          options: {
            context: "Notes entities tab failed to load named entities",
            errorClass: "red",
          },
        },
      ]);
  });

  it("loads the named entities again when the tab opens after a failure", async () => {
    let failures = 1;
    const { search, calls } = entitySearch(async () => {
      if (failures-- > 0) throw new Error("Search worker stopped");
      return [association];
    });
    const { logic } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });
    logic.setSelectedSidebarSection("namedEntities");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("error");

    logic.setSelectedSidebarSection("notes");
    logic.setSelectedSidebarSection("namedEntities");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("success");

    expect(calls).toHaveLength(2);
    expect(logic.state.loadedNamedEntityAssociationsByContentId).toEqual({
      [CONTENT_ID]: [association],
    });
  });

  it("keeps the named entities of earlier content", async () => {
    const { search } = entitySearch(async (params) =>
      params.results[0]!.id === CONTENT_ID ? [association] : [],
    );
    const { logic, initialInputs } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });
    logic.setSelectedSidebarSection("namedEntities");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("success");

    logic.receiveInputs({
      ...initialInputs,
      ...entityInputs(search),
      contentEntityId: "content-2",
      resolvedContentEntityId: "content-2",
      resolvedContentEntity: buildPageEntity("content-2"),
    });
    logic.setSelectedSidebarSection("namedEntities");
    await expect
      .poll(() => logic.state.namedEntityAssociationsLoadState)
      .toBe("success");

    expect(logic.state.loadedNamedEntityAssociationsByContentId).toEqual({
      [CONTENT_ID]: [association],
      "content-2": [],
    });
  });

  it("does not report a named entity load that fails after close", async () => {
    const answer = Promise.withResolvers<NamedEntityAssociation[]>();
    const { search } = entitySearch(() => answer.promise);
    const { logic, capturedErrors } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });
    logic.setSelectedSidebarSection("namedEntities");

    await logic.cleanup();
    answer.reject(new Error("Search worker stopped"));
    await Promise.allSettled([answer.promise]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(capturedErrors).toEqual([]);
    expect(logic.state.namedEntityAssociationsLoadState).toBe("running");
  });

  it("drops the named entities of content that is no longer shown", async () => {
    const answer = Promise.withResolvers<NamedEntityAssociation[]>();
    const { search, calls } = entitySearch(() => answer.promise);
    const { logic, initialInputs } = await setupNotesListViewLogicTest({
      inputs: entityInputs(search),
    });
    logic.setSelectedSidebarSection("namedEntities");

    logic.receiveInputs({
      ...initialInputs,
      contentEntityId: "content-2",
      resolvedContentEntityId: "content-2",
      resolvedContentEntity: undefined,
    });
    answer.resolve([association]);
    await answer.promise;
    await Promise.resolve();

    expect(calls).toHaveLength(1);
    expect(logic.state).toMatchObject({
      selectedSidebarSection: "notes",
      loadedNamedEntityAssociationsByContentId: {},
      namedEntityAssociationsLoadState: "pristine",
    });
  });
});
