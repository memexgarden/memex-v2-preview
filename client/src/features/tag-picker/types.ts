import type { BackgroundModuleRemoteInterface } from "@/background-worker/common";
import type { GlobalReader } from "@/features/core/logic/global-reader";
import type { TaskState } from "@app/common/features/core/logic/logic";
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
  searchUserTags(params?: SearchUserTagsParams): Promise<SearchUserTagsResult>;
  createFolder(
    name: string,
    parent_id?: TagFolder["id"],
    id?: TagFolder["id"],
    position?: number,
  ): Promise<string>;
  renameFolder(id: TagFolder["id"], name: string): Promise<void>;
  deleteFolder(id: TagFolder["id"]): Promise<void>;
  getTagFolders(): Promise<TagFolder[]>;
  reorderFolderChild(params: {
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
