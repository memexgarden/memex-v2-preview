import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { TagsGlobalLogicPluginDependencies } from "./tags-global-plugin-types";

/**
 * Saves a new tag or folder and its place in a folder, and gives its ID. A tag
 * whose name the account has already keeps its stored ID.
 *
 * Rule W: these are parts of one user write. When cleanup starts after the tag
 * is created, the tag still goes to its folder, so there is no signal.
 */
export function saveNewTagOrFolder(
  deps: {
    createTag(tag: {
      id: string;
      tagName: string;
    }): Effect.Effect<{ tagId: string }, unknown>;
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
): Effect.Effect<string, unknown> {
  const { id, name, type, folderId, position } = params;
  return Effect.gen(function* () {
    if (type === "folder") {
      yield* cacheRead(() =>
        deps.folders.createFolder(name, folderId, id, position),
      );
      return id;
    }
    const { tagId } = yield* deps.createTag({ id, tagName: name });
    if (folderId) {
      yield* cacheRead(() =>
        deps.folders.reorderFolderChild({
          sourceLocationId: undefined,
          targetLocationId: folderId,
          reorderedEntity: { id: tagId, type: "tag", newOrder: position },
        }),
      );
    }
    return tagId;
  });
}
