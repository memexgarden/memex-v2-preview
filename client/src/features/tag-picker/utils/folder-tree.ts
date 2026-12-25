import type { TagFolder } from "../types";
import { DEFAULT_SPACE_BETWEEN } from "./item-order";

export const MOVE_INTO_ITSELF_MESSAGE =
  "A folder cannot move into itself or into a folder inside it.";

export function getNextPosition(folder: Pick<TagFolder, "members">): number {
  return folder.members.length > 0
    ? Math.max(...folder.members.map((member) => member.position)) +
        DEFAULT_SPACE_BETWEEN
    : DEFAULT_SPACE_BETWEEN;
}

/** Says if `folderId` is the outer folder itself or somewhere inside it. */
export function isInFolder(
  folders: TagFolder[],
  params: { folderId: string; outerFolderId: string },
): boolean {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const found = new Set([params.outerFolderId]);
  // A set also visits the values that the loop adds.
  for (const id of found) {
    if (id === params.folderId) return true;
    for (const member of byId.get(id)?.members ?? []) {
      if (member.type === "folder") found.add(member.id);
    }
  }
  return false;
}

export interface KeptChildFolder {
  id: string;
  parentId: string;
  /** Its place in the list of the new parent, or undefined if that list has it. */
  position: number | undefined;
}

/**
 * The tree shows only folders that another folder lists. So the child folders
 * of a deleted folder go to the end of the folder that lists the deleted one.
 * A child that another folder lists too, for example after a stopped move,
 * stays there.
 */
export function getChildFoldersToKeep(
  folders: TagFolder[],
  params: { deletedFolderId: string; rootFolderId: string | undefined },
): KeptChildFolder[] {
  const { deletedFolderId, rootFolderId } = params;
  const deleted = folders.find((folder) => folder.id === deletedFolderId);
  if (!deleted) return [];
  const others = folders.filter((folder) => folder.id !== deletedFolderId);
  const getListsOf = (id: string) =>
    others.filter((folder) => folder.members.some((item) => item.id === id));

  const possibleParents = getListsOf(deletedFolderId).filter(
    (folder) =>
      !isInFolder(folders, {
        folderId: folder.id,
        outerFolderId: deletedFolderId,
      }),
  );
  const newParent =
    possibleParents.find((folder) => folder.id === deleted.parent_id) ??
    possibleParents[0] ??
    others.find((folder) => folder.id === rootFolderId);

  let nextPosition = newParent && getNextPosition(newParent);
  const kept: KeptChildFolder[] = [];
  for (const { id, type } of deleted.members) {
    const child = others.find((folder) => folder.id === id);
    if (type !== "folder" || !child) continue;
    const [otherList] = getListsOf(id);
    if (otherList) {
      if (child.parent_id === deletedFolderId) {
        kept.push({ id, parentId: otherList.id, position: undefined });
      }
    } else if (newParent && nextPosition !== undefined) {
      kept.push({ id, parentId: newParent.id, position: nextPosition });
      nextPosition += DEFAULT_SPACE_BETWEEN;
    }
  }
  return kept;
}
