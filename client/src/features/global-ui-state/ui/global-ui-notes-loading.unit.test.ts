// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type {
  ContentReferences,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

type ReferencesRequest = {
  contentId: string;
  contentIds?: string[];
  mode?: string;
  noteAuthorScope?: string;
  publicToken?: string;
};

const emptyReferences: ContentReferences = {
  contentEntities: [],
  tagEntities: [],
};

function buildTag(id: string): TagEntity {
  return { id, name: `Tag ${id}`, created_at: 1, updated_at: 1 };
}

describe("global UI notes loading", () => {
  it("loads the own and shared notes of a page once", async () => {
    const requests: ReferencesRequest[] = [];
    const note = buildAnnotationEntity("note-1", "Own note");
    const tag = buildTag("tag-1");
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          getReferencesForContentId: async (request: ReferencesRequest) => {
            requests.push(request);
            return request.noteAuthorScope === "own"
              ? {
                  contentEntities: [note],
                  tagEntities: [tag],
                  rootReferenceIds: [note.id],
                }
              : emptyReferences;
          },
        },
      },
    });

    const result = await globalLogic.loadNotesForContentId("page-1");

    expect(result).toBeDefined();
    expect(requests.map((request) => request.noteAuthorScope)).toEqual([
      "own",
      "shared",
    ]);
    expect(requests.every((request) => request.mode === "content-notes")).toBe(
      true,
    );
    expect(globalLogic.state.notesLoadStateByContentEntityId["page-1"]).toBe(
      "success",
    );
    expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
      text: "Own note",
    });
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
    expect(globalLogic.plugins.tags.state.tagEntities["tag-1"]).toEqual(tag);

    await globalLogic.loadNotesForContentId("page-1");
    expect(requests).toHaveLength(2);
    await globalLogic.loadNotesForContentId("page-1", true);
    expect(requests).toHaveLength(4);
  });

  it("reads the notes of a public page with its token in one request", async () => {
    const requests: ReferencesRequest[] = [];
    const note = buildAnnotationEntity("note-1", "Public note");
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          getReferencesForContentId: async (request: ReferencesRequest) => {
            requests.push(request);
            return {
              contentEntities: [note],
              tagEntities: [],
              rootReferenceIds: [note.id],
            };
          },
        },
      },
    });

    await globalLogic.loadNotesForContentId("page-1", false, "public-token");

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      contentId: "page-1",
      publicToken: "public-token",
      mode: "content-notes",
    });
    expect(globalLogic.state.notesLoadStateByContentEntityId["page-1"]).toBe(
      "success",
    );
    expect(globalLogic.state.contentEntities["note-1"]).toBeDefined();
  });

  it("sets the error state and reports an error when the notes cannot load", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          getReferencesForContentId: async () => {
            throw new Error("Notes service is down");
          },
        },
      },
    });

    await expect(globalLogic.loadNotesForContentId("page-1")).rejects.toThrow(
      "Notes service is down",
    );

    expect(globalLogic.state.notesLoadStateByContentEntityId["page-1"]).toBe(
      "error",
    );
  });

  it("loads the replies of several annotations in one request and skips loaded ones", async () => {
    const requests: ReferencesRequest[] = [];
    const reply = buildAnnotationEntity("reply-1", "A reply");
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          getReferencesForContentId: async (request: ReferencesRequest) => {
            requests.push(request);
            return {
              contentEntities: [reply],
              tagEntities: [],
              referencesByContentEntityId: {
                "note-1": { contentEntityIds: [{ id: reply.id }], tagIds: [] },
              },
            };
          },
        },
      },
    });

    const result = await globalLogic.loadAnnotationRepliesForContentIds([
      "note-1",
      "note-2",
      "note-1",
    ]);

    expect(Object.keys(result ?? {})).toEqual(["note-1", "note-2"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      contentIds: ["note-1", "note-2"],
      mode: "annotation-relationships",
    });
    expect(globalLogic.state.notesLoadStateByContentEntityId).toMatchObject({
      "note-1": "success",
      "note-2": "success",
    });
    expect(
      globalLogic.state.referencesByContentEntityId["note-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "reply-1" }]);

    await expect(
      globalLogic.loadAnnotationRepliesForContentIds(["note-1", "note-2"]),
    ).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it("hydrates the references of an uncached annotation once for concurrent calls", async () => {
    const requests: Array<{ contentId: string }> = [];
    const page = buildPageEntity("page-1");
    const note = buildAnnotationEntity("note-1", "A note");
    const tag = buildTag("tag-1");
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          getReferencedContentForContentId: async (request: {
            contentId: string;
          }) => {
            requests.push(request);
            return { contentEntities: [page], tagEntities: [tag] };
          },
        },
      },
    });
    globalLogic.addContentEntitiesToCache([note]);

    await Promise.all([
      globalLogic.hydrateAnnotationReferencesIntoCache(["note-1", "note-1"]),
      globalLogic.hydrateAnnotationReferencesIntoCache(["note-1"]),
    ]);

    expect(requests).toHaveLength(1);
    expect(globalLogic.state.contentEntities["page-1"]).toBeDefined();
    expect(
      globalLogic.state.referencesByContentEntityId["note-1"]?.contentEntityIds,
    ).toEqual([{ id: "page-1" }]);
    expect(globalLogic.plugins.tags.state.tagEntities["tag-1"]).toEqual(tag);
  });

  it("merges references without duplicates and keeps the state object when nothing changes", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.mergeReferencesByContentEntityId({
      "page-1": { contentEntityIds: [{ id: "note-1" }], tagIds: ["tag-a"] },
    });
    globalLogic.mergeReferencesByContentEntityId({
      "page-1": {
        contentEntityIds: [{ id: "note-1" }, { id: "note-2" }],
        tagIds: ["tag-a", "tag-b"],
      },
    });

    const references = globalLogic.state.referencesByContentEntityId["page-1"];
    expect(references?.contentEntityIds).toEqual([
      { id: "note-1" },
      { id: "note-2" },
    ]);
    expect(references?.tagIds).toEqual(["tag-a", "tag-b"]);

    const before = globalLogic.state.referencesByContentEntityId;
    globalLogic.mergeReferencesByContentEntityId({
      "page-1": { contentEntityIds: [{ id: "note-2" }], tagIds: ["tag-b"] },
    });
    expect(globalLogic.state.referencesByContentEntityId).toBe(before);
  });
});
