// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  buildPageEntity,
  setupLoadedGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

describe("global UI background listeners", () => {
  it("loads the global state with the cached user", async () => {
    const { globalLogic, user } = await setupLoadedGlobalUILogicTest();

    expect(globalLogic.state.loadState).toBe("success");
    expect(globalLogic.state.user?.id).toBe(user.id);
  });

  it("forwards a saved entity from the background and caches nothing new", async () => {
    const { emitters, events } = await setupLoadedGlobalUILogicTest();
    const entity = buildPageEntity("page-1");

    emitters.pageInteractions.emit({ type: "entityUpdated", entity });

    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "entityUpdated", entity });
    });
  });

  it("replaces the failed link when a replay saves it later", async () => {
    const url = "https://example.com/article";
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest({
        remote: {
          pageInteractions: {
            saveContentEntity: async () => {
              throw new Error("Failed to fetch");
            },
            upsertFailedUrlInboxEntry: async () => {
              throw new Error("Failed to fetch");
            },
          },
        },
      });
    globalLogic.setUsageEntitlement({
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 5_000_000,
    });
    await expect(
      globalLogic.importDashboardUrls({ urls: [url] }),
    ).rejects.toThrow("Failed to fetch");
    const [failed] = Object.entries(globalLogic.state.pendingSearchEntries);
    expect(failed[1]).toMatchObject({ url, loadState: "error" });
    const other = buildPageEntity("other");
    const entity = buildPageEntity("page-1", { url, normalized_url: url });

    emitters.pageInteractions.emit({ type: "entityCreated", entity: other });
    emitters.pageInteractions.emit({ type: "entityCreated", entity });

    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "entityCreated", entity });
    });
    expect(events.filter(({ type }) => type.endsWith("Swapped"))).toEqual([
      expect.objectContaining({ pendingId: failed[0], entity }),
    ]);
    expect(globalLogic.state.pendingSearchEntries).toEqual({});
  });

  it("reads changed entities again when they are in the cache", async () => {
    const updated = buildPageEntity("page-1", { title: "New title" });
    const getContentEntities = vi.fn(async () => [updated]);
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest({
        remote: { pageInteractions: { getContentEntities } },
      });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);

    emitters.pageInteractions.emit({
      type: "contentEntitiesChanged",
      entityIds: ["page-1", "page-1"],
    });

    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "entityUpdated", entity: updated });
    });
    expect(getContentEntities).toHaveBeenCalledWith({
      contentIds: ["page-1"],
    });
    expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
      title: "New title",
    });
  });

  it("ignores changed entities that are not in the cache", async () => {
    const getContentEntities = vi.fn(async () => []);
    const { emitters, events } = await setupLoadedGlobalUILogicTest({
      remote: { pageInteractions: { getContentEntities } },
    });

    emitters.pageInteractions.emit({
      type: "contentEntitiesChanged",
      entityIds: ["unknown-page"],
    });
    emitters.pageInteractions.emit({ type: "queuedSavesReplayed" });

    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "queuedSavesReplayed" });
    });
    expect(getContentEntities).not.toHaveBeenCalled();
  });

  it("applies tag storage changes to the tag cache", async () => {
    const { globalLogic, emitters } = await setupLoadedGlobalUILogicTest();
    const tag = {
      id: "tag-1",
      type: "tag",
      name: "Reading",
      created_at: 1,
      updated_at: 1,
    };

    emitters.pageInteractions.emit({
      type: "tagsStorageChanges",
      changes: {
        created: [{ id: "tag-1", data: tag }],
        updated: [],
        deleted: [],
      },
    });

    await vi.waitFor(() => {
      expect(globalLogic.plugins.tags.state.tagEntities?.["tag-1"]).toEqual(
        tag,
      );
    });

    emitters.pageInteractions.emit({
      type: "tagsStorageChanges",
      changes: { created: [], updated: [], deleted: [{ id: "tag-1" }] },
    });

    await vi.waitFor(() => {
      expect(
        globalLogic.plugins.tags.state.tagEntities?.["tag-1"],
      ).toBeUndefined();
    });
  });

  it("reports a content processing Realtime error", async () => {
    const { emitters, capturedErrors } = await setupLoadedGlobalUILogicTest();

    emitters.pageInteractions.emit({
      type: "contentProcessingRealtimeError",
      errorMessage: "channel closed",
    });

    await vi.waitFor(() => {
      expect(capturedErrors).toContainEqual(
        expect.objectContaining({
          type: "captureError",
          options: {
            context: "content-processing-realtime",
            errorClass: "yellow",
          },
        }),
      );
    });
  });

  it("forwards image upload progress and caches an uploaded image entity", async () => {
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest();
    const imageEntity = buildPageEntity("image-1");

    emitters.imageSupport.emit({
      type: "imageUploadProgress",
      progressEventId: "temp-1",
      progress: 0.5,
    });
    emitters.imageSupport.emit({
      type: "imageUploadProcessing",
      progressEventId: "temp-1",
    });
    emitters.imageSupport.emit({ type: "entityCreated", entity: imageEntity });

    await vi.waitFor(() => {
      expect(events).toContainEqual({
        type: "entityCreated",
        entity: imageEntity,
      });
    });
    expect(events).toContainEqual({
      type: "dashboardImageUploadProgress",
      tempId: "temp-1",
      progress: 0.5,
    });
    expect(events).toContainEqual({
      type: "dashboardImageUploadProcessing",
      tempId: "temp-1",
    });
    expect(globalLogic.state.contentEntities["image-1"]).toMatchObject({
      id: "image-1",
    });
  });

  it("shows an error when a cached reference image fails to upload", async () => {
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest();
    globalLogic.addContentEntitiesToCache([buildPageEntity("image-2")]);

    emitters.imageSupport.emit({
      type: "referenceImageUploadFailed",
      imageId: "image-2",
      willRetry: true,
    });

    await vi.waitFor(() => {
      expect(events).toContainEqual({
        type: "showError",
        errorCategory: "yellow",
        message:
          "Couldn’t upload the highlight image. Memex will retry on this device.",
      });
    });
  });

  it("reads the entities that an agent run changed once per event", async () => {
    const changed = buildPageEntity("page-2", { title: "Agent title" });
    const getContentEntities = vi.fn(async () => [changed]);
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest({
        remote: { pageInteractions: { getContentEntities } },
      });
    const executionEvent = {
      type: "executionEvent",
      event: {
        id: "event-1",
        executionId: "execution-1",
        type: "source_effect",
        effect: { contentEntityIds: ["page-2"] },
      },
    };

    emitters.aiExecutions.emit(executionEvent);
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "entityUpdated", entity: changed });
    });
    emitters.aiExecutions.emit(executionEvent);

    await vi.waitFor(() => {
      expect(globalLogic.state.contentEntities["page-2"]).toMatchObject({
        title: "Agent title",
      });
    });
    expect(getContentEntities).toHaveBeenCalledTimes(1);
  });

  it("applies a changed user document from the auth events", async () => {
    const { globalLogic, emitters, user } =
      await setupLoadedGlobalUILogicTest();
    const renamedUser = { ...user, name: "Renamed reader" };

    emitters.auth.emit({
      type: "authStateChanged",
      user: renamedUser,
      hasAuthSession: true,
    });

    await vi.waitFor(() => {
      expect(globalLogic.state.user?.name).toBe("Renamed reader");
    });
  });

  it("handles its own Logic events", async () => {
    const getCurrentUser = vi.fn(async () => null);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote: { auth: { getCurrentUser } },
    });

    globalLogic.events.emit({
      type: "searchViewModeChanged",
      viewMode: "grid",
    } as never);
    globalLogic.events.emit({ type: "sidebarOpen" } as never);
    globalLogic.events.emit({ type: "sidebarOpen" } as never);

    expect(globalLogic.state.searchViewMode).toBe("grid");
    await vi.waitFor(() => {
      expect(getCurrentUser).toHaveBeenCalledWith(false, {
        refreshIfStale: true,
      });
    });
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("checks the account settings again when the window gets focus", async () => {
    const getCurrentUser = vi.fn(async () => null);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote: { auth: { getCurrentUser } },
    });

    window.dispatchEvent(new Event("focus"));

    await vi.waitFor(() => {
      expect(getCurrentUser).toHaveBeenCalledWith(false, {
        refreshIfStale: true,
      });
    });
    expect(globalLogic.state.extensionInvalidated).toBe(false);
  });

  it("stops the listeners on cleanup", async () => {
    const { globalLogic, emitters, events } =
      await setupLoadedGlobalUILogicTest();

    await globalLogic.cleanup();
    emitters.pageInteractions.emit({ type: "queuedSavesReplayed" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events).not.toContainEqual({ type: "queuedSavesReplayed" });
  });
});
