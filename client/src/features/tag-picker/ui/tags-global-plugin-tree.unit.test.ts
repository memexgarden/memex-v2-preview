import { describe, expect, it, vi } from "vitest";
import {
  ROOT,
  deferred,
  memberIds,
  setup,
  setupLoaded,
  shownError,
} from "./test-tags-global-plugin";

vi.mock("@app/common/features/core/utils/generate-uuid", () => ({
  generateUUID: () => "generated",
}));

describe("TagsGlobalLogicPlugin tag tree writes", () => {
  it("renames a tag and a folder in the cache before the request ends", async () => {
    const { plugin, folders, pageInteractions } = await setupLoaded();

    const renamingTag = plugin.renameTagOrFolder({
      id: "a",
      name: " Renamed ",
      type: "tag",
    });
    expect(plugin.state.tagEntities.a.name).toBe("Renamed");
    await renamingTag;
    await plugin.renameTagOrFolder({ id: "f1", name: "Box", type: "folder" });

    expect(plugin.state.tagFolders.f1.name).toBe("Box");
    expect(pageInteractions.renameTag).toHaveBeenCalledExactlyOnceWith({
      tagId: "a",
      name: "Renamed",
    });
    expect(folders.renameFolder).toHaveBeenCalledExactlyOnceWith("f1", "Box");

    await plugin.renameTagOrFolder({ id: "a", name: "  ", type: "tag" });
    expect(pageInteractions.renameTag).toHaveBeenCalledOnce();
  });

  it("loads the library again after a failed write, and shows the failure", async () => {
    const { plugin, deps, pageInteractions } = await setupLoaded();
    pageInteractions.renameTag.mockRejectedValue(new Error("offline"));

    await plugin.renameTagOrFolder({ id: "a", name: "New", type: "tag" });

    expect(
      deps.loadLibraryResourcesIntoGlobalCache,
    ).toHaveBeenCalledExactlyOnceWith({ force: true, requireFullTags: true });
    expect(plugin.state.tagEntities.a.name).toBe("Alpha");
    expect(deps.captureError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      "tags-plugin:rename-tag",
      "red",
    );
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error renaming tag/folder: offline")],
    ]);
  });

  it("shows the failure of the write when the new load fails too", async () => {
    const { plugin, deps, folders } = await setupLoaded();
    folders.renameFolder.mockRejectedValue(new Error("refused"));
    deps.loadLibraryResourcesIntoGlobalCache.mockRejectedValue(
      new Error("offline"),
    );
    await plugin.renameTagOrFolder({ id: "f1", name: "Box", type: "folder" });
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error loading tags: offline", "yellow")],
      [shownError("Error renaming tag/folder: refused")],
    ]);
  });

  it("updates the data of a tag, and rejects when the write fails", async () => {
    const { plugin, deps, pageInteractions } = await setupLoaded();
    await plugin.updateTag({ tagId: "a", data: { name: "Updated" } });
    expect(plugin.state.tagEntities.a).toMatchObject({
      name: "Updated",
      created_at: 1,
    });

    pageInteractions.updateTag.mockRejectedValue(new Error("offline"));
    await expect(
      plugin.updateTag({ tagId: "a", data: { name: "Again" } }),
    ).rejects.toThrow("offline");
    expect(plugin.state.tagEntities.a.name).toBe("Alpha");
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error updating tag: offline")],
    ]);
  });

  it("moves a tag from the root to a folder at its position", async () => {
    const { plugin, folders } = await setupLoaded();
    await plugin.moveTagOrFolder({
      itemId: "a",
      newparent_id: "f1",
      newPosition: 1500,
    });
    expect(memberIds(plugin, ROOT)).toEqual(["b", "f1"]);
    expect(memberIds(plugin, "f1")).toEqual(["c", "a", "f2"]);
    expect(folders.reorderFolderChild).toHaveBeenCalledExactlyOnceWith({
      sourceLocationId: undefined,
      targetLocationId: "f1",
      reorderedEntity: { id: "a", type: "tag", newOrder: 1500 },
      isCopy: false,
    });
  });

  it("copies a tag, but always moves a folder and changes its parent", async () => {
    const { plugin, folders } = await setupLoaded();
    await plugin.moveTagOrFolder({
      itemId: "c",
      newparent_id: undefined,
      oldparent_id: "f1",
      newPosition: 500,
      isMove: false,
    });
    expect(memberIds(plugin, ROOT)).toEqual(["c", "a", "b", "f1"]);
    expect(memberIds(plugin, "f1")).toEqual(["c", "f2"]);

    await plugin.moveTagOrFolder({
      itemId: "f2",
      newparent_id: ROOT,
      oldparent_id: "f1",
      newPosition: 9000,
      isMove: false,
    });
    expect(memberIds(plugin, "f1")).toEqual(["c"]);
    expect(memberIds(plugin, ROOT).at(-1)).toBe("f2");
    expect(plugin.state.tagFolders.f2.parent_id).toBe(ROOT);
    expect(
      folders.reorderFolderChild.mock.calls.map(
        ([params]: unknown[]) => (params as { isCopy: boolean }).isCopy,
      ),
    ).toEqual([true, false]);
  });

  it("adds a view after the last member, and ignores an unknown folder", async () => {
    const { plugin, folders } = await setupLoaded();
    await plugin.addViewToFolder({ folderId: "f1", viewId: "v1" });
    const members = plugin.state.tagFolders.f1.members;
    expect(members.at(-1)).toMatchObject({ id: "v1", type: "view" });
    expect(members.at(-1)!.position).toBeGreaterThan(2000);
    expect(folders.addViewToFolder).toHaveBeenCalledExactlyOnceWith({
      folderId: "f1",
      viewId: "v1",
    });

    await plugin.addViewToFolder({ folderId: "none", viewId: "v1" });
    expect(folders.addViewToFolder).toHaveBeenCalledOnce();
  });

  it("creates a tag in the root folder and saves its place", async () => {
    const { plugin, folders, pageInteractions } = await setupLoaded();
    const id = await plugin.createTagOrFolder({
      name: " Fresh ",
      type: "tag",
      parent_id: "",
      position: 1500,
    });
    expect(id).toBe("generated");
    expect(plugin.state.tagEntities.generated.name).toBe("Fresh");
    expect(memberIds(plugin, ROOT)).toEqual(["a", "generated", "b", "f1"]);
    expect(pageInteractions.createNewTag).toHaveBeenCalledExactlyOnceWith({
      id: "generated",
      tagName: "Fresh",
    });
    expect(folders.reorderFolderChild).toHaveBeenCalledExactlyOnceWith({
      sourceLocationId: undefined,
      targetLocationId: ROOT,
      reorderedEntity: { id: "generated", type: "tag", newOrder: 1500 },
    });
  });

  it("creates a tag without a folder, and a folder with its parent", async () => {
    const { plugin, folders } = await setupLoaded();
    await plugin.createTagOrFolder({
      name: "Loose",
      type: "tag",
      parent_id: "f1",
      position: 1,
      id: "loose",
      addToFolder: false,
    });
    expect(memberIds(plugin, "f1")).toEqual(["c", "f2"]);
    expect(folders.reorderFolderChild).not.toHaveBeenCalled();

    await plugin.createTagOrFolder({
      name: "Box",
      type: "folder",
      parent_id: "f1",
      position: 7000,
      id: "box",
      addToFolder: false,
    });
    expect(memberIds(plugin, "f1")).toEqual(["c", "f2", "box"]);
    expect(plugin.state.tagFolders.box).toMatchObject({
      name: "Box",
      parent_id: "f1",
      members: [],
    });
    expect(folders.createFolder).toHaveBeenCalledExactlyOnceWith(
      "Box",
      "f1",
      "box",
      7000,
    );
  });

  it("shows an error when no folder can hold a new item", async () => {
    const { plugin, deps, pageInteractions } = setup();
    await expect(
      plugin.createTagOrFolder({
        name: "Fresh",
        type: "tag",
        parent_id: "",
        position: 1,
      }),
    ).resolves.toBeUndefined();
    expect(pageInteractions.createNewTag).not.toHaveBeenCalled();
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [
        shownError(
          "Error creating tag/folder: No target folder available for creating tag/folder",
        ),
      ],
    ]);
  });

  it("deletes a tag from each folder, and frees the child folders of a deleted folder", async () => {
    const { plugin, folders, pageInteractions } = await setupLoaded();
    await plugin.deleteTagOrFolder({ id: "a", type: "tag" });
    expect(memberIds(plugin, ROOT)).toEqual(["b", "f1"]);
    expect(plugin.state.tagEntities.a).toBeUndefined();
    expect(pageInteractions.deleteTag).toHaveBeenCalledExactlyOnceWith({
      tagId: "a",
    });

    await plugin.deleteTagOrFolder({ id: "f1", type: "folder" });
    expect(memberIds(plugin, ROOT)).toEqual(["b"]);
    expect(plugin.state.tagFolders.f1).toBeUndefined();
    expect(plugin.state.tagFolders.f2.parent_id).toBe("");
    expect(plugin.state.tagEntities.c).toBeDefined();
    expect(folders.deleteFolder).toHaveBeenCalledExactlyOnceWith("f1");
  });

  it("rejects a failed delete or member removal without a message, and reports only the tag", async () => {
    const { plugin, deps, folders, pageInteractions } = await setupLoaded();
    pageInteractions.deleteTag.mockRejectedValue(new Error("offline"));
    folders.removeFolderMember.mockRejectedValue(new Error("offline"));

    await expect(
      plugin.deleteTagOrFolder({ id: "a", type: "tag" }),
    ).rejects.toThrow("offline");
    await expect(
      plugin.removeFolderMember({ folderId: "f1", memberId: "c" }),
    ).rejects.toThrow("offline");

    expect(memberIds(plugin, ROOT)).toEqual(["a", "b", "f1"]);
    expect(memberIds(plugin, "f1")).toEqual(["c", "f2"]);
    expect(
      deps.captureError.mock.calls.map(([, context, errorClass]) => [
        context,
        errorClass,
      ]),
    ).toEqual([["tags-plugin:delete-tag-or-folder", "red"]]);
    expect(deps.logger.error).not.toHaveBeenCalled();
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
  });

  it("removes a member of a folder, and ignores an unknown folder", async () => {
    const { plugin, folders } = await setupLoaded();
    await plugin.removeFolderMember({ folderId: "f1", memberId: "c" });
    expect(memberIds(plugin, "f1")).toEqual(["f2"]);
    await plugin.removeFolderMember({ folderId: "none", memberId: "c" });
    expect(folders.removeFolderMember).toHaveBeenCalledExactlyOnceWith({
      folderId: "f1",
      memberId: "c",
    });
  });

  it("shows a failed write of the user also when the plugin closed during it", async () => {
    const { plugin, deps, folders } = await setupLoaded();
    const write = deferred<undefined>();
    folders.reorderFolderChild.mockReturnValue(write.promise);
    const moving = plugin.moveTagOrFolder({
      itemId: "a",
      newparent_id: "f1",
      newPosition: 1,
    });
    await plugin.cleanup();
    write.reject(new Error("offline"));
    await moving;
    expect(deps.events.emitDetached.mock.calls).toEqual([
      [shownError("Error moving tag/folder: offline")],
    ]);
  });
});
