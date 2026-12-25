import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type {
  FolderMemberType,
  TagFolder,
  TagsGlobalLogicPluginState,
} from "@/features/tag-picker/types";
import {
  getChildFoldersToKeep,
  getNextPosition,
} from "@/features/tag-picker/utils/folder-tree";

type TagFolders = TagsGlobalLogicPluginState["tagFolders"];
type TagEntities = TagsGlobalLogicPluginState["tagEntities"];
type TagLibrary = Pick<
  TagsGlobalLogicPluginState,
  "tagFolders" | "tagEntities"
>;

function areTagEntitiesEqual(
  left: TagEntity | undefined,
  right: TagEntity,
): boolean {
  if (left == null) {
    return false;
  }

  const leftKeys = Object.keys(left) as Array<keyof TagEntity>;
  const rightKeys = Object.keys(right) as Array<keyof TagEntity>;
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.is(left[key], right[key]))
  );
}

export function normalizeTagId(id?: string | null): string | undefined {
  if (!id) {
    return undefined;
  }
  const trimmed = id.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Returns `current` itself when no tag differs, so that the state does not change. */
export function mergeTagEntities(
  current: TagEntities,
  tagEntities: TagEntity[],
): TagEntities {
  let nextTagEntities = current;

  for (const tagEntity of tagEntities) {
    if (areTagEntitiesEqual(current[tagEntity.id], tagEntity)) {
      continue;
    }
    if (nextTagEntities === current) {
      nextTagEntities = { ...current };
    }
    nextTagEntities[tagEntity.id] = tagEntity;
  }

  return nextTagEntities;
}

/** The library of a shared resource: one root folder with its tags in order. */
export function buildSharedResourceTagLibrary(
  tagEntities: TagEntity[],
  rootFolderId: string,
): TagLibrary {
  return {
    tagEntities: Object.fromEntries(tagEntities.map((tag) => [tag.id, tag])),
    tagFolders: {
      [rootFolderId]: {
        id: rootFolderId,
        name: "root",
        parent_id: "",
        members: tagEntities.map((tag, index) => ({
          id: tag.id,
          type: "tag" as const,
          position: index + 1,
        })),
        created_at: 0,
        updated_at: 0,
      },
    },
  };
}

export function buildTagLibrary(
  resources: Pick<LibraryResourceSnapshot, "tags" | "tagFolders">,
): TagLibrary {
  const tagEntities = resources.tags.reduce<Record<string, TagEntity>>(
    (acc, tag) => {
      acc[tag.id] = tag;
      return acc;
    },
    {},
  );
  const tagFolders = resources.tagFolders.reduce<Record<string, TagFolder>>(
    (acc, folder) => {
      acc[folder.id] = folder;
      return acc;
    },
    {},
  );
  return { tagEntities, tagFolders };
}

export function getRootFolderId(tagFolders: TagFolders): string {
  const folders = Object.values(tagFolders);
  const rootFolder =
    folders.find(
      (f) => typeof f.name === "string" && f.name.toLowerCase() === "root",
    ) ?? folders.find((f) => f.parent_id == null);
  return rootFolder?.id || "";
}

export function renameInTagLibrary(
  { tagFolders, tagEntities }: TagLibrary,
  params: { id: string; name: string; type: "tag" | "folder" },
): Partial<TagLibrary> {
  const { id, name, type } = params;
  if (type === "folder" && tagFolders[id]) {
    return {
      tagFolders: {
        ...tagFolders,
        [id]: {
          ...tagFolders[id],
          name,
          updated_at: Date.now(),
        },
      },
    };
  }
  if (type === "tag" && tagEntities[id]) {
    return {
      tagEntities: {
        ...tagEntities,
        [id]: {
          ...tagEntities[id],
          name,
          updated_at: Date.now(),
        },
      },
    };
  }
  return {};
}

export function moveInTagFolders(
  tagFolders: TagFolders,
  params: {
    itemId: string;
    itemType: FolderMemberType;
    sourceId: string;
    targetId: string;
    position: number;
    /** A copy stays in its source folder. */
    isMove: boolean;
  },
): TagFolders {
  const { itemId, itemType, sourceId, targetId, position, isMove } = params;
  const updatedTagFolders = { ...tagFolders };

  if (isMove && updatedTagFolders[sourceId]) {
    updatedTagFolders[sourceId] = {
      ...updatedTagFolders[sourceId],
      members: updatedTagFolders[sourceId].members.filter(
        (c) => c.id !== itemId,
      ),
      updated_at: Date.now(),
    };
  }

  if (updatedTagFolders[targetId]) {
    const newMembers = [...updatedTagFolders[targetId].members].filter(
      (c) => c.id !== itemId,
    );
    newMembers.push({
      id: itemId,
      type: itemType,
      position,
    });
    newMembers.sort((a, b) => a.position - b.position);

    updatedTagFolders[targetId] = {
      ...updatedTagFolders[targetId],
      members: newMembers,
      updated_at: Date.now(),
    };
  }

  if (updatedTagFolders[itemId]) {
    updatedTagFolders[itemId] = {
      ...updatedTagFolders[itemId],
      parent_id: targetId,
      updated_at: Date.now(),
    };
  }

  return updatedTagFolders;
}

/** Without a position, the view goes after the last member. */
export function addViewToTagFolder(
  targetFolder: TagFolder,
  params: { viewId: string; position?: number },
): TagFolder {
  const nextMembers = targetFolder.members.filter(
    (member) => member.id !== params.viewId,
  );
  const position = params.position ?? getNextPosition({ members: nextMembers });
  return {
    ...targetFolder,
    members: [
      ...nextMembers,
      {
        id: params.viewId,
        type: "view" as const,
        position,
      },
    ],
    updated_at: Date.now(),
  };
}

export function addNewItemToTagLibrary(
  { tagFolders, tagEntities }: TagLibrary,
  params: {
    id: string;
    name: string;
    type: "tag" | "folder";
    /** The folder that gets the item, or undefined for a tag without a folder. */
    folderId: string | undefined;
    position: number;
  },
): Partial<TagLibrary> {
  const { id, name, type, folderId, position } = params;
  const now = Date.now();
  const updatedTagFolders = { ...tagFolders };
  if (folderId && updatedTagFolders[folderId]) {
    const newMembers = [...updatedTagFolders[folderId].members];
    newMembers.push({ id, type, position });
    newMembers.sort((a, b) => a.position - b.position);
    updatedTagFolders[folderId] = {
      ...updatedTagFolders[folderId],
      members: newMembers,
      updated_at: now,
    };
  }

  if (type === "folder") {
    if (!folderId) {
      throw new Error("No target folder available for creating tag/folder");
    }
    updatedTagFolders[id] = {
      id,
      name,
      parent_id: folderId,
      members: [],
      created_at: now,
      updated_at: now,
    };
    return { tagFolders: updatedTagFolders };
  }

  return {
    tagFolders: updatedTagFolders,
    tagEntities: {
      ...tagEntities,
      [id]: {
        id,
        name,
        created_at: now,
        updated_at: now,
      },
    },
  };
}

export function deleteFromTagLibrary(
  { tagFolders, tagEntities }: TagLibrary,
  params: { id: string; type: "tag" | "folder" },
): TagLibrary {
  const { id, type } = params;
  const updatedTagFolders = { ...tagFolders };

  Object.keys(updatedTagFolders).forEach((folderId) => {
    updatedTagFolders[folderId] = {
      ...updatedTagFolders[folderId],
      members: updatedTagFolders[folderId].members.filter(
        (member) => member.id !== id,
      ),
    };
  });
  if (type === "folder") {
    const keptChildren = getChildFoldersToKeep(Object.values(tagFolders), {
      deletedFolderId: id,
      rootFolderId: getRootFolderId(tagFolders),
    });
    for (const { id: childId, parentId, position } of keptChildren) {
      updatedTagFolders[childId] = {
        ...updatedTagFolders[childId],
        parent_id: parentId,
      };
      if (position === undefined) continue;
      const parent = updatedTagFolders[parentId];
      updatedTagFolders[parentId] = {
        ...parent,
        members: [...parent.members, { id: childId, type: "folder", position }],
      };
    }
    delete updatedTagFolders[id];
  }

  const updatedTagEntities = { ...tagEntities };
  if (type === "tag") {
    delete updatedTagEntities[id];
  }

  return { tagFolders: updatedTagFolders, tagEntities: updatedTagEntities };
}

export function removeFromTagFolder(
  tagFolders: TagsGlobalLogicPluginState["tagFolders"],
  params: { folderId: string; memberId: string },
): TagsGlobalLogicPluginState["tagFolders"] {
  const folder = tagFolders[params.folderId];
  return {
    ...tagFolders,
    [params.folderId]: {
      ...folder,
      members: folder.members.filter((m) => m.id !== params.memberId),
      updated_at: Date.now(),
    },
  };
}

interface ShownChange<Value> {
  before: Value;
  shown: Value;
}

/** Undoes the fields that still have the value of the change. */
function undoFields<Entry extends object>(
  current: Entry,
  { before, shown }: ShownChange<Entry>,
): Entry {
  const entry = { ...current };
  for (const key of Object.keys(before) as Array<keyof Entry>)
    if (before[key] !== shown[key] && current[key] === shown[key])
      entry[key] = before[key];
  return entry;
}

/** Undoes the change of a folder that changed again after it. */
function undoFolder(
  current: TagFolder,
  { before, shown }: ShownChange<TagFolder>,
): TagFolder {
  const has = (folder: TagFolder, member: TagFolder["members"][number]) =>
    folder.members.some(({ id }) => id === member.id);
  return {
    ...undoFields(current, { before, shown }),
    members: [
      ...current.members.filter(
        (member) => has(before, member) || !has(shown, member),
      ),
      ...before.members.filter(
        (member) => !has(shown, member) && !has(current, member),
      ),
    ].sort((a, b) => a.position - b.position),
  };
}

function undoEntries<Entry>(
  current: Record<string, Entry>,
  { before, shown }: ShownChange<Record<string, Entry>>,
  undoEntry: (current: Entry, change: ShownChange<Entry>) => Entry,
): Record<string, Entry> {
  const entries = { ...current };
  for (const id of Object.keys({ ...before, ...shown })) {
    if (before[id] === shown[id]) continue;
    if (current[id] === shown[id]) {
      if (id in before) entries[id] = before[id];
      else delete entries[id];
    } else if (before[id] && shown[id] && current[id]) {
      entries[id] = undoEntry(current[id], {
        before: before[id],
        shown: shown[id],
      });
    }
  }
  return entries;
}

/** Takes a shown change back. Later changes stay. */
export function undoInTagLibrary(
  current: TagLibrary,
  { before, shown }: { before: TagLibrary; shown: Partial<TagLibrary> },
): TagLibrary {
  const { tagFolders, tagEntities } = shown;
  return {
    tagFolders: tagFolders
      ? undoEntries(
          current.tagFolders,
          { before: before.tagFolders, shown: tagFolders },
          undoFolder,
        )
      : current.tagFolders,
    tagEntities: tagEntities
      ? undoEntries(
          current.tagEntities,
          { before: before.tagEntities, shown: tagEntities },
          undoFields,
        )
      : current.tagEntities,
  };
}
