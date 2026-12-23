// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { setupDashboardLogicTest } from "./test-dashboard-logic";

const page = buildPageEntity("Memex_(computer)");
const otherPage = buildPageEntity("As_We_May_Think");
const selector = {
  id: "selector-1",
  type: "selector",
  selector_type: "text_selector",
  target_id: page.id,
  quote: "a device in which an individual stores all his books",
  created_at: 1,
  updated_at: 1,
} as SelectorEntity;

function notesState(logic: { state: Record<string, unknown> }) {
  const {
    showNotes,
    showSettings,
    activeRoute,
    selectedContentId,
    notesContentStack,
    notesSourceContextByContentEntityId,
    notesForceLoadRequestKeyByContentEntityId,
    initialEditNoteId,
    initialNotesSidebarSection,
  } = logic.state;
  return {
    showNotes,
    showSettings,
    activeRoute,
    selectedContentId,
    notesContentStack,
    notesSourceContextByContentEntityId,
    notesForceLoadRequestKeyByContentEntityId,
    initialEditNoteId,
    initialNotesSidebarSection,
  };
}

describe("DashboardLogic notes requests", () => {
  it("opens the notes of a page on the page alone", async () => {
    const { logic, globalLogic } = await setupDashboardLogicTest();
    globalLogic.addContentEntitiesToCache([page]);

    expect(notesState(logic)).toEqual({
      showNotes: false,
      showSettings: false,
      activeRoute: "search",
      selectedContentId: undefined,
      notesContentStack: [],
      notesSourceContextByContentEntityId: {},
      notesForceLoadRequestKeyByContentEntityId: {},
      initialEditNoteId: undefined,
      initialNotesSidebarSection: undefined,
    });

    logic.showNotesForDashboardRequest({
      contentEntityId: page.id,
      initialEditNoteId: "note-9",
      initialSidebarSection: "notes",
      sourceContext: { sharedResourceId: "shared-1" },
    });

    expect(notesState(logic)).toEqual({
      showNotes: true,
      showSettings: false,
      activeRoute: "notes",
      selectedContentId: page.id,
      notesContentStack: [page.id],
      notesSourceContextByContentEntityId: {
        [page.id]: { sharedResourceId: "shared-1" },
      },
      notesForceLoadRequestKeyByContentEntityId: {},
      initialEditNoteId: "note-9",
      initialNotesSidebarSection: "notes",
    });
  });

  it("opens a note on top of the page that its cached references name, and reloads that page", async () => {
    const { logic, globalLogic } = await setupDashboardLogicTest();
    const note = buildAnnotationEntity("note-1", "Bush describes the memex");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page, note],
      referencesByContentEntityId: {
        [note.id]: { contentEntityIds: [{ id: page.id }], tagIds: [] },
      },
    });

    logic.showNotesForDashboardRequest({ contentEntityId: note.id });
    logic.showNotesForDashboardRequest({ contentEntityId: note.id });

    expect(notesState(logic)).toMatchObject({
      selectedContentId: note.id,
      notesContentStack: [page.id, note.id],
      notesForceLoadRequestKeyByContentEntityId: { [page.id]: 2 },
    });
  });

  it("finds the page of a note through its highlight and through a parent note", async () => {
    const { logic, globalLogic } = await setupDashboardLogicTest();
    const highlightNote = buildAnnotationEntity("note-1", "On the highlight");
    const reply = buildAnnotationEntity("note-2", "A comment on the note");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page, selector, highlightNote, reply],
      referencesByContentEntityId: {
        [highlightNote.id]: {
          contentEntityIds: [{ id: selector.id }],
          tagIds: [],
        },
        [reply.id]: {
          contentEntityIds: [{ id: highlightNote.id }],
          tagIds: [],
        },
      },
    });

    logic.showNotesForDashboardRequest({ contentEntityId: highlightNote.id });
    expect(logic.state.notesContentStack).toEqual([page.id, highlightNote.id]);

    logic.showNotesForDashboardRequest({ contentEntityId: reply.id });
    expect(logic.state.notesContentStack).toEqual([page.id, reply.id]);
  });

  it("uses the reference ids of the note when the cache has no references for it", async () => {
    const { logic, globalLogic } = await setupDashboardLogicTest();
    const note = buildAnnotationEntity("note-1", "Bush describes the memex", {
      reference_content_ids: ["missing-entity", otherPage.id],
    });
    globalLogic.addContentEntitiesToCache([otherPage, note]);

    logic.showNotesForDashboardRequest({ contentEntityId: note.id });

    expect(logic.state.notesContentStack).toEqual([otherPage.id, note.id]);
  });

  it("skips reply references and opens a note with no root reference on its own", async () => {
    const { logic, globalLogic } = await setupDashboardLogicTest();
    const note = buildAnnotationEntity("note-1", "First note");
    const loopNote = buildAnnotationEntity("note-2", "Second note");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page, note, loopNote],
      referencesByContentEntityId: {
        [note.id]: {
          contentEntityIds: [
            { id: page.id, type: "reply" },
            { id: loopNote.id },
          ],
          tagIds: [],
        },
        [loopNote.id]: { contentEntityIds: [{ id: note.id }], tagIds: [] },
      },
    });

    logic.showNotesForDashboardRequest({ contentEntityId: note.id });

    expect(notesState(logic)).toMatchObject({
      selectedContentId: note.id,
      notesContentStack: [note.id],
      notesForceLoadRequestKeyByContentEntityId: {},
    });
  });

  it("opens the notes route without content when no content is current", async () => {
    const { logic } = await setupDashboardLogicTest();

    logic.showNotesForDashboardRequest({
      initialEditNoteId: "note-3",
      initialSidebarSection: "namedEntities",
    });

    expect(notesState(logic)).toEqual({
      showNotes: true,
      showSettings: false,
      activeRoute: "notes",
      selectedContentId: undefined,
      notesContentStack: [],
      notesSourceContextByContentEntityId: {},
      notesForceLoadRequestKeyByContentEntityId: {},
      initialEditNoteId: "note-3",
      initialNotesSidebarSection: "namedEntities",
    });
  });
});
