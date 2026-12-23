// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

function buildUnsavedPage(id: string): ContentEntity {
  return { ...buildPageEntity(id), unsaved: true } as ContentEntity;
}

describe("global UI page save and delete", () => {
  it("saves an unsaved entity through the background and caches the result", async () => {
    const savedRequests: unknown[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          saveContentEntity: async (request: { data: ContentEntity }) => {
            savedRequests.push(request.data);
            return { ...request.data, title: "Saved by the server" };
          },
        },
      },
    });

    const saved = await globalLogic.saveUnsavedContentEntity(
      buildUnsavedPage("page-1"),
    );

    expect(saved).toMatchObject({ id: "page-1", title: "Saved by the server" });
    expect(savedRequests).toHaveLength(1);
    expect(savedRequests[0]).not.toHaveProperty("unsaved");
    expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
      title: "Saved by the server",
    });
  });

  it("skips an entity that is already saved and rolls back a failed save", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          saveContentEntity: async () => {
            throw new Error("Save refused");
          },
        },
      },
    });

    await expect(
      globalLogic.saveUnsavedContentEntity(buildPageEntity("page-1")),
    ).resolves.toBeUndefined();

    const unsaved = buildUnsavedPage("page-2");
    await expect(globalLogic.saveUnsavedContentEntity(unsaved)).rejects.toThrow(
      "Save refused",
    );
    expect(globalLogic.state.contentEntities["page-2"]).toMatchObject({
      unsaved: true,
    });
  });

  it("marks the current page as optimistically saved and clears the mark on request", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.addContentEntitiesToCache([buildUnsavedPage("page-1")]);
    globalLogic.setCurrentContentEntity("page-1");

    await expect(globalLogic.savePage()).resolves.toBe(false);
    expect(globalLogic.state.optimisticSavedContentEntityIds.size).toBe(0);

    globalLogic.setViewerStorageReady(true);
    await expect(globalLogic.savePage()).resolves.toBe(true);
    expect(
      globalLogic.state.optimisticSavedContentEntityIds.has("page-1"),
    ).toBe(true);
    await expect(globalLogic.savePage()).resolves.toBe(false);

    globalLogic.clearOptimisticSavedContentEntityIds(["page-1"]);
    expect(globalLogic.state.optimisticSavedContentEntityIds.size).toBe(0);
  });

  it("removes the optimistic mark when the external page fails to save", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.addContentEntitiesToCache([buildUnsavedPage("page-1")]);
    globalLogic.setCurrentContentEntity("page-1");
    globalLogic.setViewerStorageReady(true);
    globalLogic.setExternalCurrentPage({
      url: "https://example.com",
      title: "Example",
      getLatestPageContent: () => null,
      saveCurrentPage: async () => {
        throw new Error("Page save failed");
      },
    });

    await expect(globalLogic.savePage()).rejects.toThrow("Page save failed");

    expect(globalLogic.state.optimisticSavedContentEntityIds.size).toBe(0);
  });

  it("stages, shows and cancels the page delete dialog", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    expect(globalLogic.stageCurrentPageDelete()).toBe(false);

    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
    globalLogic.setCurrentContentEntity("page-1");
    globalLogic.setViewerStorageReady(true);
    expect(globalLogic.stageCurrentPageDelete()).toBe(true);
    expect(globalLogic.state.showDeletePageConfirmation).toBe(false);
    expect(globalLogic.showDeletePageConfirmation()).toBe(true);
    expect(globalLogic.state).toMatchObject({
      pendingDeleteContentEntityId: "page-1",
      showDeletePageConfirmation: true,
      deletePageState: "pristine",
    });

    globalLogic.cancelPageDelete();
    expect(globalLogic.state.pendingDeleteContentEntityId).toBeUndefined();
    expect(globalLogic.state.showDeletePageConfirmation).toBe(false);
  });

  it("removes a deleted page with its notes from the cache", async () => {
    const deletedPageIds: string[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          deletePage: async (request: { pageId: string }) => {
            deletedPageIds.push(request.pageId);
          },
        },
      },
    });
    const page = buildPageEntity("page-1");
    const otherPage = buildPageEntity("page-2");
    const note = buildAnnotationEntity("note-1", "A note");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [page, otherPage, note],
      referencesByContentEntityId: {
        [page.id]: { contentEntityIds: [{ id: note.id }], tagIds: [] },
        [otherPage.id]: { contentEntityIds: [], tagIds: [] },
      },
    });
    globalLogic.setCurrentContentEntity("page-1");
    globalLogic.setViewerStorageReady(true);
    globalLogic.showDeletePageConfirmation();

    await expect(globalLogic.confirmPageDelete()).resolves.toBe(true);

    expect(deletedPageIds).toEqual(["page-1"]);
    expect(globalLogic.state.contentEntities["page-1"]).toBeUndefined();
    expect(globalLogic.state.contentEntities["note-1"]).toBeUndefined();
    expect(globalLogic.state.contentEntities["page-2"]).toBeDefined();
    expect(globalLogic.state.currentContentEntity).toBeUndefined();
    expect(globalLogic.state.pendingDeleteContentEntityId).toBeUndefined();
  });

  it("keeps the page and reports an error when the delete fails", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          deletePage: async () => {
            throw new Error("Delete refused");
          },
        },
      },
    });
    const errors: unknown[] = [];
    globalLogic.events.listen((event) => {
      if (event.type === "showError") errors.push(event);
    });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
    globalLogic.setCurrentContentEntity("page-1");
    globalLogic.setViewerStorageReady(true);
    globalLogic.stageCurrentPageDelete();

    await expect(globalLogic.confirmPageDelete()).resolves.toBe(false);

    expect(globalLogic.state.deletePageState).toBe("error");
    expect(globalLogic.state.contentEntities["page-1"]).toBeDefined();
    expect(errors).toMatchObject([
      { message: "Error deleting page: Delete refused" },
    ]);
  });
});
