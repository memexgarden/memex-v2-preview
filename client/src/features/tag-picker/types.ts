import type { Effect } from "effect";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { GlobalReader } from "@/features/core/logic/global-reader";
import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type {
  TagFolder,
  FolderMember,
  FolderMemberType,
  SearchUserTagsParams,
  SearchUserTagsResult,
} from "@app/common/features/tag-picker/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";

/** What a consumer that renders its own search field and add control wires to them. */
export interface TagPickerSearchHandle {
  handleKeyboardEvent: (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => boolean;
  openFavoriteAddMenu: (target: HTMLElement, folderId?: string) => void;
  setSearchElement: (element: HTMLInputElement | null) => void;
}

export type TagPickerEvent = { type: "nothing" };

export interface TagsGlobalLogicPluginState {
  loadState: TaskState;
  loadError: string | null;
  foldersLoadState: TaskState;
  foldersLoadError: string | null;
  tagFolders: {
    [folderId: string]: TagFolder;
  };
  tagEntities: {
    [tagId: string]: TagEntity;
  };
}

export type TagsReader = GlobalReader<TagsGlobalLogicPluginState, never>;

export type {
  TagFolder,
  FolderMember,
  FolderMemberType,
  SearchUserTagsParams,
  SearchUserTagsResult,
};

export interface TagPickerBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<TagPickerEvent> {
  getPreferences(): Promise<{
    listMode: "lastUsed" | "favourites";
    recentTagIds: string[];
  }>;
  setListMode(params: { listMode: "lastUsed" | "favourites" }): Promise<void>;
  setRecentTagIds(params: { tagIds: string[] }): Promise<void>;
  searchUserTags(
    params?: SearchUserTagsParams,
    options?: RpcCallOptions,
  ): Promise<SearchUserTagsResult>;
  createFolder(
    name: string,
    parent_id?: TagFolder["id"],
    id?: TagFolder["id"],
    position?: number,
    expectedUserId?: string,
  ): Promise<string>;
  renameFolder(
    id: TagFolder["id"],
    name: string,
    expectedUserId?: string,
  ): Promise<void>;
  deleteFolder(id: TagFolder["id"], expectedUserId?: string): Promise<void>;
  getTagFolders(): Promise<TagFolder[]>;
  reorderFolderChild(params: {
    expectedUserId?: string;
    sourceLocationId: TagFolder["id"] | undefined;
    targetLocationId: TagFolder["id"] | undefined;
    reorderedEntity: {
      id: TagFolder["id"] | TagEntity["id"] | string;
      type: FolderMemberType;
      newOrder: number;
    };
    isCopy?: boolean;
  }): Promise<void>;
  addViewToFolder(params: {
    folderId: TagFolder["id"];
    viewId: string;
    position?: number;
  }): Promise<void>;
  removeFolderMember(params: {
    expectedUserId?: string;
    folderId: TagFolder["id"];
    memberId: string;
  }): Promise<void>;
}

export type { TagPickerProps } from "./ui/tag-picker-props";

export const FOLDER_MEMBER_DRAG_MIME_TYPE = "application/x-memex-folder-member";
export const SEARCH_RESULT_DRAG_MIME_TYPE = "application/x-memex-search-result";

export type FolderMemberDragPayload = {
  type: "view";
  viewId: string;
};

export function serializeFolderMemberDragPayload(
  payload: FolderMemberDragPayload,
): string {
  return JSON.stringify(payload);
}

export function parseFolderMemberDragPayload(
  value: string | undefined,
): FolderMemberDragPayload | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(value) as Partial<FolderMemberDragPayload>;
    if (parsed.type === "view" && isValidPayloadId(parsed.viewId)) {
      return {
        type: parsed.type,
        viewId: parsed.viewId,
      };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export type SearchResultDragPayload = {
  type: "search-result";
  contentId: string;
};

export function serializeSearchResultDragPayload(
  payload: SearchResultDragPayload,
): string {
  return JSON.stringify(payload);
}

export function parseSearchResultDragPayload(
  value: string | undefined,
): SearchResultDragPayload | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(value) as Partial<SearchResultDragPayload>;
    if (parsed.type === "search-result" && isValidPayloadId(parsed.contentId)) {
      return {
        type: parsed.type,
        contentId: parsed.contentId,
      };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

function isValidPayloadId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** The tags plugin of the global UI Logic, as other features use it. */
export interface TagsGlobalPluginInterface
  extends LogicPluginLifecycle, LogicStateStore<TagsGlobalLogicPluginState> {
  readonly reader: TagsReader;
  applyViewerBridgeSnapshot(update: Partial<TagsGlobalLogicPluginState>): void;
  replaceCachedTagEntities(
    tagEntities: TagsGlobalLogicPluginState["tagEntities"],
  ): void;
  setCachedLibraryTags(snapshot: Partial<TagsGlobalLogicPluginState>): void;
  setCachedLibraryFolders(params: {
    loadState: TaskState;
    loadError: string | null;
    tagFolders: TagsGlobalLogicPluginState["tagFolders"];
    tags?: TagEntity[];
  }): void;
  setSharedResourceTags(tagEntities: TagEntity[], rootFolderId: string): void;
  cacheTagEntities(tagEntities: TagEntity[]): void;
  applyTagToContentEntityCache(params: {
    contentId: string;
    tagId: string;
    tagEntity?: TagEntity;
  }): { didChange: boolean; allowed: boolean };
  removeTagFromContentEntityCache(params: {
    contentId: string;
    tagId: string;
    emitCurrentContentEntityUpdated?: boolean;
  }): boolean;
  persistTagForContentEntity(params: {
    contentId: string;
    tagId: string;
    name?: string;
  }): Promise<void>;
  persistTagRemovalForContentEntity(params: {
    contentId: string;
    tagId: string;
  }): Promise<void>;
  addTagForContentEntity(
    params:
      | { contentId: string; tagId: string; name?: string }
      | { contentId: string; name: string; tagId?: string },
  ): Promise<void>;
  removeTagForContentEntity(params: {
    contentId: string;
    tagId: string;
  }): Promise<void>;
  createTagOrFolder(params: {
    name: string;
    type: "tag" | "folder";
    parent_id: string;
    position: number;
    id?: string;
    addToFolder?: boolean;
  }): Promise<string | undefined>;
  renameTagOrFolder(params: {
    id: string;
    name: string;
    type: "tag" | "folder";
  }): Promise<void>;
  deleteTagOrFolder(params: {
    id: string;
    type: "tag" | "folder";
  }): Promise<void>;
  updateTag(params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  }): Promise<void>;
  moveTagOrFolder(params: {
    itemId: string;
    itemType?: FolderMemberType;
    newparent_id: string | undefined;
    newPosition: number;
    oldparent_id?: string | undefined;
    isMove?: boolean;
  }): Promise<void>;
  addViewToFolder(params: {
    folderId: string;
    viewId: string;
    position?: number;
  }): Promise<void>;
  removeFolderMember(params: {
    folderId: string;
    memberId: string;
  }): Promise<void>;
  searchUserTags(
    params?: SearchUserTagsParams,
  ): Effect.Effect<SearchUserTagsResult, unknown>;
  ensureTagEntitiesLoaded(tagIds: string[]): Promise<TagEntity[]>;
  loadAllTagsIntoCache(options?: {
    force?: boolean;
  }): Promise<TagEntity[] | undefined>;
  /** Tells whether a library change was saved since the call or still runs. */
  trackLibraryChanges(): () => boolean;
  /** Ends when the changes that run at the call have ended. */
  waitForLibraryChanges(): Effect.Effect<void>;
}
