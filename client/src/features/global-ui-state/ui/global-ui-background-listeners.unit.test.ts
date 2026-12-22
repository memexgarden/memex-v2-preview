// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { UserDoc } from "@app/common/features/users/types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
  type GlobalUIHarnessRemote,
} from "./test-fixtures/global-ui-harness";

type BackgroundEmitters = {
  auth: EventEmitter<unknown>;
  pageInteractions: EventEmitter<unknown>;
  imageSupport: EventEmitter<unknown>;
  aiExecutions: EventEmitter<unknown>;
};

/**
 * A global UI Logic after its global state load, so its background
 * listeners run. The test gives the background events through `emitters`.
 */
async function setupLoadedGlobalUI(options?: {
  remote?: GlobalUIHarnessRemote;
  user?: UserDoc;
}) {
  const user = options?.user ?? buildTestUser();
  const emitters: BackgroundEmitters = {
    auth: new EventEmitter<unknown>(),
    pageInteractions: new EventEmitter<unknown>(),
    imageSupport: new EventEmitter<unknown>(),
    aiExecutions: new EventEmitter<unknown>(),
  };
  const remote: GlobalUIHarnessRemote = {
    ...options?.remote,
    auth: {
      readCachedCurrentUserForBoot: async () => user,
      hydrateCurrentUserBootBundle: async () => null,
      hydrateCurrentUserProfile: async () => user,
      ...options?.remote?.auth,
    },
    globalUI: {
      getAskAiDebugPreference: async () => false,
      ...options?.remote?.globalUI,
    },
    libraryResources: {
      listResources: async () => ({
        views: [],
        tags: [],
        tagFolders: [],
        tagsIncluded: true,
      }),
      ...options?.remote?.libraryResources,
    },
    pageInteractions: {
      subscribeToContentChanges: async () => undefined,
      unsubscribeFromContentChanges: async () => undefined,
      ...options?.remote?.pageInteractions,
    },
  };
  // The global state load listens to these modules too.
  const otherEmitters = Object.fromEntries(
    ["settings", "tagPicker", "userProfile", "entitlements", "globalUI"].map(
      (name) => [name, new EventEmitter<unknown>()],
    ),
  );
  const harness = await setupGlobalUILogicTest({
    remote,
    remoteEvents: { ...otherEmitters, ...emitters },
  });
  await harness.globalLogic.refreshGlobalState();
  const events: Array<{ type: string } & Record<string, unknown>> = [];
  harness.globalLogic.events.listen((event) => {
    events.push(event as { type: string } & Record<string, unknown>);
  });
  return { ...harness, emitters, events, user };
}

describe("global UI background listeners", () => {
  it("loads the global state with the cached user", async () => {
    const { globalLogic, user } = await setupLoadedGlobalUI();

    expect(globalLogic.state.loadState).toBe("success");
    expect(globalLogic.state.user?.id).toBe(user.id);
  });

  it("forwards a saved entity from the background and caches nothing new", async () => {
    const { emitters, events } = await setupLoadedGlobalUI();
    const entity = buildPageEntity("page-1");

    emitters.pageInteractions.emit({ type: "entityUpdated", entity });

    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "entityUpdated", entity });
    });
  });

  it("reads changed entities again when they are in the cache", async () => {
    const updated = buildPageEntity("page-1", { title: "New title" });
    const getContentEntities = vi.fn(async () => [updated]);
    const { globalLogic, emitters, events } = await setupLoadedGlobalUI({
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
    const { emitters, events } = await setupLoadedGlobalUI({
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
    const { globalLogic, emitters } = await setupLoadedGlobalUI();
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
    const { emitters, capturedErrors } = await setupLoadedGlobalUI();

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
    const { globalLogic, emitters, events } = await setupLoadedGlobalUI();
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
    const { globalLogic, emitters, events } = await setupLoadedGlobalUI();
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
    const { globalLogic, emitters, events } = await setupLoadedGlobalUI({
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
    const { globalLogic, emitters, user } = await setupLoadedGlobalUI();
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
    const { globalLogic } = await setupLoadedGlobalUI({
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
    const { globalLogic } = await setupLoadedGlobalUI({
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
    const { globalLogic, emitters, events } = await setupLoadedGlobalUI();

    await globalLogic.cleanup();
    emitters.pageInteractions.emit({ type: "queuedSavesReplayed" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events).not.toContainEqual({ type: "queuedSavesReplayed" });
  });
});
