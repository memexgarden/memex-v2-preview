import type { TagsGlobalLogicPluginDependencies } from "./tags-global-plugin-types";

/**
 * Saves a new tag or folder and its place in a folder, and gives its ID.
 *
 * Rule W: these are parts of one user write. When cleanup starts after the tag
 * is created, the tag still goes to its folder, so there is no signal.
 */
export async function saveNewTagOrFolder(
  deps: {
    pageInteractions: Pick<
      TagsGlobalLogicPluginDependencies["pageInteractions"],
      "createNewTag"
    >;
    folders: Pick<
      TagsGlobalLogicPluginDependencies["folders"],
      "createFolder" | "reorderFolderChild"
    >;
  },
  params: {
    id: string;
    name: string;
    type: "tag" | "folder";
    /** The folder that gets the item. A tag can be without one. */
    folderId: string | undefined;
    position: number;
  },
): Promise<string> {
  const { id, name, type, folderId, position } = params;
  if (type === "folder") {
    if (!folderId) {
      throw new Error("No target folder available for creating tag/folder");
    }
    await deps.folders.createFolder(name, folderId, id, position);
  } else {
    const { tagId: newTagId } = await deps.pageInteractions.createNewTag({
      id,
      tagName: name,
    });

    if (folderId) {
      await deps.folders.reorderFolderChild({
        sourceLocationId: undefined,
        targetLocationId: folderId,
        reorderedEntity: {
          id: newTagId,
          type: "tag",
          newOrder: position,
        },
      });
    }
  }
  return id;
}
