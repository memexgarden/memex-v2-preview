// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

describe("BaseGlobalUILogic content cache", () => {
  it("adds entities once and keeps the cached object when nothing changed", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const page = buildPageEntity("Memex");

    globalLogic.addContentEntitiesToCache([page]);
    const cached = globalLogic.state.contentEntities[page.id];
    expect(cached).toMatchObject({ id: page.id, title: page.title });

    const stateBefore = globalLogic.state.contentEntities;
    globalLogic.addContentEntitiesToCache([{ ...page }]);
    expect(globalLogic.state.contentEntities).toBe(stateBefore);
  });

  it("keeps the renderable content of a cached note when a fetch returns none", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const note = buildAnnotationEntity("note-1", "Cached text");
    globalLogic.addContentEntitiesToCache([note]);

    globalLogic.addContentEntitiesToCache([
      { ...note, content: { type: "doc", content: [] }, text: "Fetched" },
    ]);

    expect(globalLogic.state.contentEntities[note.id]).toMatchObject({
      content: note.content,
      text: "Fetched",
    });
  });

  it("merges references and tags by content entity", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const page = buildPageEntity("Vannevar_Bush");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page],
      referencesByContentEntityId: {
        [page.id]: { contentEntityIds: [{ id: "note-1" }], tagIds: ["tag-a"] },
      },
    });

    globalLogic.mergeReferencesByContentEntityId({
      [page.id]: { contentEntityIds: [{ id: "note-2" }], tagIds: ["tag-b"] },
    });

    const references = globalLogic.state.referencesByContentEntityId[page.id];
    expect(
      references.contentEntityIds.map((reference) => reference.id),
    ).toEqual(["note-1", "note-2"]);
    expect(references.tagIds).toEqual(["tag-a", "tag-b"]);
  });

  it("hydrates note references from the cache when every reference is cached", async () => {
    const { globalLogic, logger } = await setupGlobalUILogicTest();
    const page = buildPageEntity("Hypertext");
    const note = buildAnnotationEntity("note-1", "About hypertext", {
      tag_ids: ["tag-a"],
    });
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page, note],
      referencesByContentEntityId: {
        [note.id]: { contentEntityIds: [{ id: page.id }], tagIds: ["tag-c"] },
      },
    });

    await globalLogic.hydrateAnnotationReferencesIntoCache([note.id]);

    expect(globalLogic.state.referencesByContentEntityId[note.id]).toEqual({
      contentEntityIds: [{ id: page.id }],
      tagIds: ["tag-c"],
    });
    expect(logger.entries).toEqual([]);
  });

  it("fetches note references that are not cached and caches the result", async () => {
    const page = buildPageEntity("Associative_trails");
    const note = buildAnnotationEntity("note-2", "Trails", {
      tag_ids: ["tag-b"],
    });
    const requests: unknown[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          getReferencedContentForContentId: async (
            params: never,
          ): Promise<ContentReferences> => {
            requests.push(params);
            return {
              contentEntities: [page],
              tagEntities: [],
            } as unknown as ContentReferences;
          },
        },
      },
    });
    globalLogic.addContentEntitiesToCache([note]);

    await globalLogic.hydrateAnnotationReferencesIntoCache([note.id, note.id]);

    expect(requests).toEqual([{ contentId: note.id, publicToken: undefined }]);
    expect(globalLogic.state.contentEntities[page.id]).toMatchObject({
      id: page.id,
    });
    expect(globalLogic.state.referencesByContentEntityId[note.id]).toEqual({
      contentEntityIds: [{ id: page.id }],
      tagIds: ["tag-b"],
    });
  });

  it("replaces and reconciles cached entities and tags", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const page = buildPageEntity("Memex_machine", { tag_ids: ["tag-a"] });
    globalLogic.replaceContentEntityCache({ [page.id]: page });
    expect(Object.keys(globalLogic.state.contentEntities)).toEqual([page.id]);

    globalLogic.addTempImageContentToCache({
      imageId: "image-1",
      dataUrl: "data:image/png;base64,AAAA",
      description: "Diagram",
    });
    expect(globalLogic.state.contentEntities["image-1"]).toMatchObject({
      type: "image",
      description: "Diagram",
    });
  });
});
