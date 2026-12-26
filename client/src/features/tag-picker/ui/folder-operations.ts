import { cacheRead } from "@/features/core/utils/cache-read";
import type {
  TagsGlobalLogicPluginState,
  TagsGlobalPluginInterface,
} from "../types";
import { isInFolder, MOVE_INTO_ITSELF_MESSAGE } from "../utils/folder-tree";
import {
  getRootFolderId,
  moveInTagFolders,
} from "../utils/tag-library-updates";
import type { TagsGlobalLogicPluginDependencies } from "./tags-global-plugin-types";

export function prepareFolderMove(
  deps: Pick<TagsGlobalLogicPluginDependencies, "folders" | "getGlobalState">,
  tagFolders: TagsGlobalLogicPluginState["tagFolders"],
  params: Parameters<TagsGlobalPluginInterface["moveTagOrFolder"]>[0],
) {
  const { itemId, newparent_id, newPosition, oldparent_id } = params;
  const expectedUserId = deps.getGlobalState().user?.id;
  if (!tagFolders) return undefined;

  const isFolder = !!tagFolders[itemId];
  const isMove = isFolder || (params.isMove ?? true);
  const itemType = params.itemType ?? (isFolder ? "folder" : "tag");
  const rootFolderId = getRootFolderId(tagFolders);
  const targetId = newparent_id ?? rootFolderId;
  if (
    isFolder &&
    isInFolder(Object.values(tagFolders), {
      folderId: targetId,
      outerFolderId: itemId,
    })
  ) {
    throw new Error(MOVE_INTO_ITSELF_MESSAGE);
  }
  return {
    shown: {
      tagFolders: moveInTagFolders(tagFolders, {
        itemId,
        itemType,
        sourceId: oldparent_id ?? rootFolderId,
        targetId,
        position: newPosition,
        isMove,
      }),
    },
    save: cacheRead(() =>
      deps.folders.reorderFolderChild({
        expectedUserId,
        sourceLocationId: oldparent_id,
        targetLocationId: newparent_id,
        reorderedEntity: {
          id: itemId,
          type: itemType,
          newOrder: newPosition,
        },
        isCopy: !isMove,
      }),
    ),
  };
}
