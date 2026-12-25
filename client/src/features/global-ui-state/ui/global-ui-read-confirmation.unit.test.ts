// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

function buildNote(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

const emptyReferences: ContentReferences = {
  contentEntities: [],
  tagEntities: [],
};

describe("global UI note read confirmation", () => {
  it("keeps a new note on its page until a notes read returns it", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          saveAnnotationWithRelationships: async () => ({ entities: [] }),
          getReferencesForContentId: async () => emptyReferences,
        },
      },
    });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);

    await globalLogic.saveNoteToPage(
      buildNote("A new note"),
      "page-1",
      "note-1",
    );
    expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
      unsaved: false,
    });

    await globalLogic.loadNotesForContentId("page-1", true);

    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
  });

  it.each(["own", "shared"])(
    "drops a note that was deleted elsewhere after the %s notes read returned it",
    async (scope) => {
      let isDeleted = false;
      const { globalLogic } = await setupGlobalUILogicTest({
        initialUser: buildTestUser(),
        remote: {
          pageInteractions: {
            saveAnnotationWithRelationships: async () => ({ entities: [] }),
            getReferencesForContentId: async (request: {
              noteAuthorScope?: string;
            }): Promise<ContentReferences> =>
              isDeleted || request.noteAuthorScope !== scope
                ? emptyReferences
                : {
                    contentEntities: [
                      buildAnnotationEntity("note-1", "A new note"),
                    ],
                    tagEntities: [],
                    rootReferenceIds: ["note-1"],
                  },
          },
        },
      });
      const readNoteIds = async () => {
        await globalLogic.loadNotesForContentId("page-1", true);
        return globalLogic.state.referencesByContentEntityId[
          "page-1"
        ]?.contentEntityIds.map(({ id }) => id);
      };
      globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
      await globalLogic.saveNoteToPage(
        buildNote("A new note"),
        "page-1",
        "note-1",
      );
      expect(await readNoteIds()).toEqual(["note-1"]);

      isDeleted = true;

      expect(await readNoteIds()).toEqual([]);
    },
  );

  it("drops a deleted note that a notes read does not return", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          saveAnnotationWithRelationships: async () => ({ entities: [] }),
          getReferencesForContentId: async () => emptyReferences,
          deleteAnnotation: async () => undefined,
        },
      },
    });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
    await globalLogic.saveNoteToPage(
      buildNote("A new note"),
      "page-1",
      "note-1",
    );

    await globalLogic.deleteAnnotation("note-1");
    await globalLogic.loadNotesForContentId("page-1", true);

    expect(globalLogic.state.contentEntities["note-1"]).toBeUndefined();
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toEqual([]);
  });

  it("keeps a new note whose delete failed until a notes read returns it", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          saveAnnotationWithRelationships: async () => ({ entities: [] }),
          getReferencesForContentId: async () => emptyReferences,
          deleteAnnotation: async () => {
            throw new Error("Delete refused");
          },
        },
      },
    });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
    await globalLogic.saveNoteToPage(
      buildNote("A new note"),
      "page-1",
      "note-1",
    );

    await globalLogic.deleteAnnotation("note-1");
    await globalLogic.loadNotesForContentId("page-1", true);

    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
  });
});
