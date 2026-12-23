import { describe, expect, it, vi } from "vitest";
import {
  ROOT,
  deferred,
  folder,
  library,
  setup,
  setupLoaded,
  shownError,
  tag,
} from "./test-tags-global-plugin";

vi.mock("@app/common/features/core/utils/generate-uuid", () => ({
  generateUUID: () => "generated",
}));

describe("TagsGlobalLogicPlugin cache", () => {
  it("keeps the tag map when no cached tag changes, and adds only changed tags", () => {
    const { plugin } = setup();
    plugin.replaceCachedTagEntities({ a: tag("a", "Alpha") });
    const before = plugin.state.tagEntities;

    plugin.cacheTagEntities([tag("a", "Alpha")]);
    expect(plugin.state.tagEntities).toBe(before);

    plugin.cacheTagEntities([tag("a", "Renamed"), tag("b", "Beta")]);
    expect(plugin.state.tagEntities).toEqual({
      a: tag("a", "Renamed"),
      b: tag("b", "Beta"),
    });
    expect(before).toEqual({ a: tag("a", "Alpha") });
  });

  it("copies the tag load state to the folders only when the snapshot has none", () => {
    const { plugin } = setup();
    plugin.setCachedLibraryTags({ loadState: "error", loadError: "down" });
    expect(plugin.state).toMatchObject({
      foldersLoadState: "error",
      foldersLoadError: "down",
    });

    plugin.setCachedLibraryTags({
      loadState: "success",
      foldersLoadState: "running",
    });
    expect(plugin.state).toMatchObject({
      loadState: "success",
      foldersLoadState: "running",
      foldersLoadError: "down",
    });
  });

  it("stores library folders with the tags that come with them", () => {
    const { plugin } = setup();
    const tagFolders = { [ROOT]: folder(ROOT, []) };
    plugin.setCachedLibraryFolders({
      loadState: "success",
      loadError: null,
      tagFolders: tagFolders as never,
      tags: [tag("a", "Alpha")],
    });
    expect(plugin.state.foldersLoadState).toBe("success");
    expect(plugin.state.tagFolders).toEqual(tagFolders);
    expect(plugin.state.tagEntities).toEqual({ a: tag("a", "Alpha") });
  });

  it("puts shared resource tags in one root folder in their order", () => {
    const { plugin } = setup();
    plugin.setSharedResourceTags([tag("b", "Beta"), tag("a", "Alpha")], "r");
    expect(plugin.state).toMatchObject({
      loadState: "success",
      foldersLoadState: "success",
      tagEntities: { a: tag("a", "Alpha"), b: tag("b", "Beta") },
    });
    expect(plugin.state.tagFolders).toEqual({
      r: {
        id: "r",
        name: "root",
        parent_id: "",
        members: [
          { id: "b", type: "tag", position: 1 },
          { id: "a", type: "tag", position: 2 },
        ],
        created_at: 0,
        updated_at: 0,
      },
    });
  });
});

describe("TagsGlobalLogicPlugin content entity tags", () => {
  it("adds a tag first in the entity cache, then saves it with the entity's identity", async () => {
    const { plugin, deps, global, pageInteractions } = await setupLoaded();
    global.contentEntities = {
      e1: {
        id: "saved-1",
        url: "https://page.test/",
        external_id: "ext-1",
        type: "web",
        tag_ids: ["b"],
      },
    };

    await plugin.addTagForContentEntity({ contentId: "e1", tagId: " a " });

    expect(global.contentEntities["saved-1"]).toMatchObject({
      id: "saved-1",
      tag_ids: ["a", "b"],
    });
    expect(pageInteractions.addTagRelationship).toHaveBeenCalledExactlyOnceWith(
      {
        contentEntityId: "saved-1",
        tagId: "a",
        name: undefined,
        url: "https://page.test/",
        externalId: "ext-1",
        savedId: "saved-1",
        contentType: "web",
        startSaveIfMissing: false,
      },
    );
    expect(deps.withTabBlocking).toHaveBeenCalledOnce();
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
  });

  it("starts a save for the current page and completes its onboarding step", async () => {
    const { plugin, deps, global, pageInteractions } = await setupLoaded();
    global.currentContentEntity = "page";
    deps.resolveTagOnboardingSubstep.mockReturnValue("tag-step");

    await plugin.addTagForContentEntity({ contentId: "page", name: "New" });

    expect(pageInteractions.addTagRelationship).toHaveBeenCalledWith(
      expect.objectContaining({
        contentEntityId: "page",
        tagId: "generated",
        name: "New",
        url: "https://current.test/",
        externalId: "id-of:https://current.test/",
        // The optimistic cache entry already has the ID of the page.
        savedId: "page",
        startSaveIfMissing: true,
      }),
    );
    expect(plugin.state.tagEntities.generated).toMatchObject({ name: "New" });
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [{ type: "onboarding_completeSubsteps", substepIds: ["tag-step"] }],
    ]);
  });

  it("does not save a tag that the entity has, or that the plan does not permit", async () => {
    const { plugin, deps, global, pageInteractions } = await setupLoaded();
    global.contentEntities = {
      has: { id: "has", tag_ids: ["a"] },
      unsaved: { id: "unsaved", unsaved: true, tag_ids: [] },
    };
    deps.isActionAllowed.mockReturnValue(false);

    await plugin.addTagForContentEntity({ contentId: "has", tagId: "a" });
    expect(deps.isActionAllowed).not.toHaveBeenCalled();
    await plugin.addTagForContentEntity({ contentId: "unsaved", tagId: "a" });

    expect(deps.isActionAllowed).toHaveBeenCalledWith({
      showPricingModal: true,
    });
    expect(deps.setContentEntities).not.toHaveBeenCalled();
    expect(pageInteractions.addTagRelationship).not.toHaveBeenCalled();
  });

  it("reports a failed save, also when the plugin closed during the save", async () => {
    const { plugin, deps, pageInteractions } = await setupLoaded();
    const save = deferred<undefined>();
    pageInteractions.addTagRelationship.mockReturnValue(save.promise);
    const error = new Error("offline");

    const adding = plugin.addTagForContentEntity({
      contentId: "e1",
      tagId: "a",
    });
    await plugin.cleanup();
    save.reject(error);
    await adding;

    expect(deps.captureError).toHaveBeenCalledExactlyOnceWith(
      error,
      "tags-plugin:persist-assignment",
      "red",
    );
    // The save and the caller both show the failure.
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error adding tag: offline")],
      [shownError("Error adding tag: offline")],
    ]);
  });

  it("does not report a save that failed because the extension was replaced", async () => {
    const { plugin, deps, pageInteractions } = await setupLoaded();
    deps.isExtensionContextInvalid.mockReturnValue(true);
    pageInteractions.removeTagFromContentEntity.mockRejectedValue(
      new Error("gone"),
    );
    await expect(
      plugin.persistTagRemovalForContentEntity({ contentId: "e", tagId: "a" }),
    ).rejects.toThrow("gone");
    expect(deps.captureError).not.toHaveBeenCalled();
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
  });

  it("removes a tag at once and tells the listeners of the current page", async () => {
    const { plugin, deps, global, pageInteractions } = await setupLoaded();
    global.currentContentEntity = "e1";
    global.contentEntities = { e1: { id: "e1", tag_ids: ["a", "b"] } };

    await plugin.removeTagForContentEntity({ contentId: "e1", tagId: "a" });

    expect(global.contentEntities.e1).toMatchObject({ tag_ids: ["b"] });
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [{ type: "__deprecated_currentContentEntityUpdated" }],
    ]);
    expect(
      pageInteractions.removeTagFromContentEntity,
    ).toHaveBeenCalledExactlyOnceWith({ contentId: "e1", tagId: "a" });
  });

  it("puts a tag back at its old place when the removal fails", async () => {
    const { plugin, deps, global, pageInteractions } = await setupLoaded();
    global.contentEntities = { e1: { id: "e1", tag_ids: ["a", "b", "c"] } };
    pageInteractions.removeTagFromContentEntity.mockRejectedValue(
      new Error("offline"),
    );

    await expect(
      plugin.removeTagForContentEntity({ contentId: "e1", tagId: "b" }),
    ).rejects.toThrow("offline");

    expect(global.contentEntities.e1).toMatchObject({
      tag_ids: ["a", "b", "c"],
    });
    expect(deps.captureError).toHaveBeenCalledWith(
      expect.any(Error),
      "tags-plugin:persist-removal",
      "red",
    );
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error removing tag: offline")],
    ]);
  });
});

describe("TagsGlobalLogicPlugin reads", () => {
  it("shares one load, reads the cache after it, and loads again on force", async () => {
    const { plugin, deps } = setup();
    const load = deferred<ReturnType<typeof library>>();
    deps.loadLibraryResourcesIntoGlobalCache.mockReturnValueOnce(load.promise);

    const first = plugin.loadAllTagsIntoCache();
    const second = plugin.loadAllTagsIntoCache();
    expect(plugin.state.loadState).toBe("running");
    load.resolve(library());
    expect((await first)?.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(await second).toEqual(await first);
    await plugin.loadAllTagsIntoCache();
    expect(deps.loadLibraryResourcesIntoGlobalCache).toHaveBeenCalledOnce();
    expect(plugin.state).toMatchObject({
      loadState: "success",
      foldersLoadState: "success",
    });

    const reload = plugin.loadAllTagsIntoCache({ force: true });
    expect(plugin.state.loadState).toBe("success");
    await reload;
    expect(deps.loadLibraryResourcesIntoGlobalCache).toHaveBeenCalledTimes(2);
  });

  it("gives an empty library to a user who is not signed in", async () => {
    const { plugin, deps, folders, pageInteractions } = setup();
    const signedOut = new Error("User is not authenticated");
    deps.loadLibraryResourcesIntoGlobalCache.mockRejectedValue(signedOut);
    folders.searchUserTags.mockRejectedValue(signedOut);
    pageInteractions.getTagEntities.mockRejectedValue(signedOut);

    expect(await plugin.loadAllTagsIntoCache()).toEqual([]);
    expect(plugin.state.loadState).toBe("success");
    expect(await plugin.searchUserTags({})).toEqual({
      tags: [],
      hasMore: false,
    });
    expect(await plugin.ensureTagEntitiesLoaded(["x"])).toEqual([]);
    expect(deps.captureError).not.toHaveBeenCalled();
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
  });

  it("reports a failed load and permits a new one", async () => {
    const { plugin, deps } = setup();
    deps.loadLibraryResourcesIntoGlobalCache.mockRejectedValueOnce(
      new Error("offline"),
    );
    await expect(plugin.loadAllTagsIntoCache()).rejects.toThrow("offline");
    expect(plugin.state).toMatchObject({
      loadState: "error",
      loadError: "offline",
    });
    expect(deps.captureError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      "tags-plugin:load-all-tags",
      "yellow",
    );
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error loading tags: offline", "yellow")],
    ]);
    await plugin.loadAllTagsIntoCache();
    expect(plugin.state.loadState).toBe("success");
  });

  it("keeps late hydration out of the restarted plugin cache", async () => {
    const { plugin, pageInteractions } = setup();
    await plugin.initialize();
    const tags = deferred<ReturnType<typeof tag>[]>();
    pageInteractions.getTagEntities.mockReturnValue(tags.promise);
    const hydrating = plugin.ensureTagEntitiesLoaded(["x"]);
    await plugin.cleanup();
    await plugin.initialize();
    const previous = [tag("x", "Previous")];
    tags.resolve(previous);
    expect(await hydrating).toEqual(previous);
    expect(plugin.state.tagEntities.x).toBeUndefined();
  });

  it("does not report a load that fails after the plugin closed", async () => {
    const { plugin, deps, pageInteractions } = setup();
    await plugin.initialize();
    const load = deferred<ReturnType<typeof library>>();
    const tags = deferred<ReturnType<typeof tag>[]>();
    deps.loadLibraryResourcesIntoGlobalCache.mockReturnValue(load.promise);
    pageInteractions.getTagEntities.mockReturnValue(tags.promise);

    const loading = plugin.loadAllTagsIntoCache();
    const hydrating = plugin.ensureTagEntitiesLoaded(["x"]);
    await plugin.cleanup();
    load.reject(new Error("offline"));
    tags.reject(new Error("offline"));

    await expect(loading).rejects.toThrow("offline");
    await expect(hydrating).rejects.toThrow("offline");
    expect(deps.captureError).not.toHaveBeenCalled();
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
  });

  it("reports the load of a closed run when a restarted plugin waits for it", async () => {
    const { plugin, deps } = setup();
    await plugin.initialize();
    const load = deferred<ReturnType<typeof library>>();
    deps.loadLibraryResourcesIntoGlobalCache.mockReturnValue(load.promise);

    const old = plugin.loadAllTagsIntoCache();
    await plugin.cleanup();
    await plugin.initialize();
    const current = plugin.loadAllTagsIntoCache();
    load.reject(new Error("offline"));

    await expect(old).rejects.toThrow("offline");
    await expect(current).rejects.toThrow("offline");
    expect(plugin.state.loadState).toBe("error");
    expect(deps.captureError).toHaveBeenCalledOnce();
  });

  it("caches the tags that a search finds", async () => {
    const { plugin, folders } = setup();
    expect(await plugin.searchUserTags({ query: "fo" } as never)).toMatchObject(
      { hasMore: true },
    );
    expect(folders.searchUserTags).toHaveBeenCalledWith({ query: "fo" });
    expect(plugin.state.tagEntities.found.name).toBe("Found");
  });

  it("loads only the tags that the cache does not have", async () => {
    const { plugin, deps, pageInteractions } = await setupLoaded();
    expect(await plugin.ensureTagEntitiesLoaded(["a", " "])).toEqual([]);
    expect(pageInteractions.getTagEntities).not.toHaveBeenCalled();

    await plugin.ensureTagEntitiesLoaded(["a", " remote ", "remote"]);
    expect(pageInteractions.getTagEntities).toHaveBeenCalledExactlyOnceWith({
      tag_ids: ["remote"],
    });
    expect(plugin.state.tagEntities.remote.name).toBe("Remote");

    pageInteractions.getTagEntities.mockRejectedValue(new Error("offline"));
    await expect(plugin.ensureTagEntitiesLoaded(["x"])).rejects.toThrow(
      "offline",
    );
    expect(deps.captureError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      "tags-plugin:hydrate-tag-entities",
      "yellow",
    );
  });
});
