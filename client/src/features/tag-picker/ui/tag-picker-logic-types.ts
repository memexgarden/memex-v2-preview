import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { Placement } from "@/features/core/ui/components/overlay";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ViewListItem } from "@app/common/features/views/types";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type { TagPickerSearchHandle } from "../types";

export type TagPickerListMode = "lastUsed" | "favourites";

export interface TagPickerFrozenListOrder {
  recentTagIds: string[];
  pinnedSelectedTagIds: string[];
}

export type TagPickerTagEntity = TagEntity & {
  type?: "tag" | "folder";
  location?: Array<{ parent_id: string; position: number }>;
};

export interface TagPickerContentEntityCache {
  resolveCurrentContentEntity?: () => ContentEntity | undefined;
  buildLoadedContentEntityCacheEntries: (
    entities: ContentEntity[],
  ) => Array<[string, ContentEntity]>;
}

export interface TagPickerTreeNode {
  id: string;
  rowId: string;
  name: string;
  type: "tag" | "folder" | "view" | "create-tag" | "create-folder";
  user_id?: string;
  isExpanded: boolean;
  isEmpty?: boolean;
  depth: number;
  parent_id: string;
  position: number;
  /** Tag on the content being tagged, shown above the favourites tree it is not part of. */
  isPinnedSelection?: boolean;
}

export interface TagPickerLogicState {
  /** The text in the search field. It is ahead of `query` until the typed text is painted. */
  searchText: string;
  /** The text the list filters by. */
  query: string;
  loadState: TaskState;
  loadError: string | null;
  /** Ordered tag IDs returned by `search_user_tags` for the current query. */
  serverTagIds: string[] | null;
  /** Whether `search_user_tags` has more pages for the current query. */
  serverTagsHasMore: boolean;
  /** Load state for paginated/searched tag fetches (`search_user_tags`). */
  serverTagsLoadState: TaskState;
  /** User-facing error message when `search_user_tags` fails. */
  serverTagsLoadError: string | null;
  isLoadingMoreServerTags: boolean;
  viewLoadState: TaskState;
  viewLoadError: string | null;
  preferencesState: TaskState;
  preferencesError: string | null;
  assignTagsState: TaskState;
  assignTagsError: string | null;
  mutateFolderState: TaskState;
  mutateFolderError: string | null;
  savePreferencesState: TaskState;
  savePreferencesError: string | null;
  persistState: TaskState;
  persistError: string | null;
  mutateTreeState: TaskState;
  mutateTreeError: string | null;
  pickerMode: "tags" | "views";
  listMode: TagPickerListMode;
  recentTagIds: string[];
  /**
   * The list order as it was before the first tag change since the picker
   * opened or the search was cleared. Selecting a tag keeps its row in place.
   */
  frozenListOrder: TagPickerFrozenListOrder | null;
  views: ViewListItem[];
  isMobileEditMode: boolean;
  rowMenuRowId?: string;
  rowMenuTarget?: HTMLElement;
  editingTagId?: string;
  editingRowId?: string;
  editingTagName?: string;
  expandedFolders: Record<string, boolean>;
  expandedViewRows: Record<string, boolean>;
  draggedItem?: {
    id: string;
    name: string;
    parent_id: string;
    type: "tag" | "folder" | "view" | "create-tag" | "create-folder";
  };
  dropTargetRowId?: string;
  dropPosition?: "inside" | "before" | "after";
  dropDepth?: number;
  creatingInFolderId?: string;
  creatingType?: "tag" | "folder";
  creatingAtTop?: boolean;
  newEntryName?: string;
  focusedRowId?: string;
  openPlusMenuFolderIds: Set<string>;
  favoriteAddMode?: "tag" | "view";
  favoriteAddMenuTarget?: HTMLElement;
  favoriteAddPopoutTarget?: HTMLElement;
  favoriteAddFolderId?: string;
  autoTaggingManagerInitialAddTagId: string | null;
  isCopying: boolean;
  dragPosition?: { x: number; y: number };
  pendingDeleteItem?: {
    id: string;
    name: string;
    type: "tag" | "folder";
    folderId?: string;
  };
  deletePendingItemState: TaskState;
  deletePendingItemError: string | null;
}

export type TagPickerLogicDependencies = Pick<
  ExtUIContextType,
  "services" | "globalLogic" | "bgModules" | "storage"
>;

export interface TagPickerLogicProps extends Omit<
  ExtUIContextType,
  "services" | "globalLogic" | "globalState" | "bgModules" | "storage"
> {
  contentEntityCache?: TagPickerContentEntityCache;
  contentIds?: string[];
  onEscape?: () => void;
  onSelect?: (tag: TagEntity) => void;
  displayContext?: "editor" | "editorFooter" | "searchFilters";
  readOnly?: boolean;
  editorInstanceId?: string;
  initialQuery?: string;
  /** Search text owned by a consumer with its own search field; it follows this value. */
  query?: string;
  /** Reports every change of the search text, also the picker's own resets. */
  onQueryChange?: (query: string) => void;
  /** Hands a consumer with its own search field the handle that drives the picker, and `null` on cleanup. */
  onSearchHandleChange?: (handle: TagPickerSearchHandle | null) => void;
  /** Reports whether the root "add favourite" menu or popout is open, so the owner keeps its add control visible. */
  onFavoriteAddPinnedChange?: (pinned: boolean) => void;
  targetRef?: HTMLElement | null;
  virtualReference?: { getBoundingClientRect: () => DOMRect };
  placement?: Placement;
  onNavigate?: (key: string) => void;
  libraryResources?: LibraryResourceSnapshot;
  tagEntities?: Record<string, TagPickerTagEntity>;
  selectedTagIds?: string[];
  selectedViewId?: string;
  selectCreatedTags?: boolean;
  showListModeToggle?: boolean;
  forcedListMode?: TagPickerListMode;
  onEditTag?: (tag: TagEntity) => void;
  onSelectViewId?: (viewId: string) => void | Promise<void>;
  onAddViewToAIChat?: (view: ViewListItem) => void;
  onEditView?: (view: ViewListItem) => void;
  onDropSearchResultOnTag?: (params: {
    contentId: string;
    tagId: string;
    tagName: string;
  }) => void | Promise<void>;
  onDropSearchResultOnTags?: (params: {
    contentId: string;
    tagIds: string[];
    viewId?: string;
  }) => void | Promise<void>;
  hideFolders?: boolean;
  favoriteAddViews?: ViewListItem[];
  initialFavoriteAddMode?: TagPickerLogicState["favoriteAddMode"];
  initialFavoriteAddFolderId?: string;
  onFavoriteAddComplete?: () => void;
  canUseNamedEntities?: boolean;
  fullscreen?: boolean;
  onAddAutoTagRule?: (tagId: string) => void;
}
