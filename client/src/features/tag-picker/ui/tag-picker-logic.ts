import { Logic } from "@app/common/features/core/logic/logic";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { TaskName } from "@app/common/features/core/logic/logic";
import { TaskQueue } from "@/features/core/utils/tasks";
import type { FolderMemberType } from "@app/common/features/tag-picker/types";
import type { ResourceRowMenuAction } from "@/features/core/ui/components/resource-row";
import type { ViewListItem } from "@app/common/features/views/types";
import {
  shouldEnableListModeToggle,
  getTagEntityById,
  getSelectedTagIds,
  getViewTagIds,
  getViewTagEntities,
} from "./tree-model";
import type { TagPickerRenderSnapshot } from "./tree-model";
import { getVisibleNodes } from "./visible-nodes";
import {
  bindOp,
  createTagPickerRuntime,
  type TagPickerOperationContext,
  type TagPickerQueues,
} from "../utils/tag-picker-operation-context";
import type {
  TagPickerLogicDependencies,
  TagPickerLogicProps,
  TagPickerLogicState,
  TagPickerTreeNode,
} from "./tag-picker-logic-types";
import {
  cancelRename,
  closeAutoTaggingManager,
  closeFavoriteAddMenu,
  closeFavoriteAddPopout,
  closePlusMenus,
  closeRowMenu,
  isViewRowExpanded,
  openAutoTaggingManagerForTag,
  openFavoriteAddMenu,
  openRowMenu,
  setDragPosition,
  setEditingTagName,
  setFavoriteAddMode,
  setFocusedRowId,
  setMobileEditMode,
  setNewEntryName,
  setPickerMode,
  toggleFolderExpansion,
  togglePlusMenu,
  toggleViewRowExpansion,
} from "../utils/tag-picker-view-state-operations";
import {
  focusSearch,
  focusSearchWithoutScroll,
  setDragPreviewElement,
  setDragPreviewHintElement,
  setDragPreviewTitleElement,
  setSearchElement,
  setTagListElement,
} from "../utils/tag-picker-context-queries";
import {
  getSelectedNode,
  getSharedTagOwnerView,
  getTagOwnerUserId,
  getViewById,
  getViewMenuActions,
  getVisibleTagHitCount,
  getVisibleViewHitCount,
  getVisibleViews,
  isAndTagView,
  isFavoriteMember,
  isSpecialTag,
  shouldEnableViewMode,
  shouldShowListModeToggle,
} from "../utils/tag-picker-selectors";
import {
  handleTagListScroll,
  loadMoreServerTags,
  setLoadMoreSentinelElement,
  setQuery,
  typeSearchText,
} from "../utils/tag-picker-search-operations";
import {
  expandFoldersForSelectedItems,
  refreshTree,
  retryServerTagLoad,
} from "../utils/tag-picker-load-operations";
import {
  selectListMode,
  setListMode,
} from "../utils/tag-picker-assignment-operations";
import {
  addTagToFavoritesTop,
  addViewToFavoritesTop,
  initiateRootFavoriteCreation,
} from "../utils/tag-picker-favorite-operations";
import {
  cancelNewEntry,
  cancelPendingDeleteItem,
  confirmNewEntry,
  confirmPendingDeleteItem,
  confirmRename,
  createTagByName,
  initiateChildCreation,
  requestDeleteItem,
  requestRemoveMember,
  setEditingTag,
} from "../utils/tag-picker-entry-operations";
import {
  selectTag,
  selectTagIds,
  selectView,
  selectViewById,
  unSelectTag,
} from "../utils/tag-picker-selection-operations";
import {
  canDropSearchResultOnTag,
  canDropSearchResultOnTagId,
  canDropSearchResultOnTagOrView,
  canDropSearchResultOnView,
  handleDragEnd,
  handleDragLeave,
  handleDragOver,
  handleDragStart,
  handleHeaderDragOver,
  handleListDragOver,
  handleSearchResultTagDragOver,
  handleSearchResultTagOrViewDragLeave,
  handleSearchResultTagOrViewDragOver,
  hasDraggedSearchResult,
} from "../utils/tag-picker-drag-operations";
import {
  handleDrop,
  handleListDrop,
  handleSearchResultTagDrop,
  handleSearchResultTagOrViewDrop,
} from "../utils/tag-picker-drop-operations";
import {
  closePopout,
  handleKeyboardEvent,
} from "../utils/tag-picker-keyboard-operations";
import {
  addAutoTagRule,
  addFolderRowChild,
  cancelEntryEdit,
  chooseFavoriteAddMenuItem,
  confirmEntryEdit,
  deleteOrRemoveNode,
  dragLeaveRow,
  dragOverRow,
  dropOnRow,
  endRowDrag,
  leaveRow,
  leaveSearchResultDropRow,
  openFavoriteAddMenuFromEvent,
  runResourcePickerRowMenuAction,
  runRowMenuItem,
  runTagMenuAction,
  runViewMenuAction,
  selectResourcePickerRow,
  selectTagRow,
  selectViewRow,
  startRowDrag,
  toggleResourcePickerRowExpansion,
  toggleViewRowExpansionFromEvent,
} from "../utils/tag-picker-row-operations";
import { startMobileReorder } from "../utils/tag-picker-mobile-drag-operations";
import { createInitialTagPickerState } from "../utils/tag-picker-initial-state";
import {
  applyPickerInputsChange,
  cleanupTagPicker,
  loadInitialPickerData,
} from "../utils/tag-picker-lifecycle-operations";

let nextTagPickerListId = 0;

export class TagPickerLogic extends Logic<
  TagPickerLogicDependencies & { initialInputs: TagPickerLogicProps },
  TagPickerLogicState
> {
  /** Prefix of the row element ids, unique per picker, for the search field's `aria-activedescendant`. */
  readonly rowElementIdPrefix = `tag-picker-${++nextTagPickerListId}`;
  /** Timers, request counters and DOM elements that the operation functions use. */
  private readonly runtime = createTagPickerRuntime(() => this.signal);
  private treeMutationTaskQueue = new TaskQueue();
  private persistenceTaskQueue = new TaskQueue();
  // The tree mutation queue is ONLY for tree structure mutations (move, reorder, create in folder, rename, delete)
  // Tag selection/unselection does NOT use this queue - they run sequentially but independently
  private readonly queues: TagPickerQueues = {
    treeMutation: {
      run: <Result>(task: () => Promise<Result>): Promise<Result> =>
        this.runQueuedTask(this.treeMutationTaskQueue, "mutateTree", task),
    },
    persistence: {
      run: <Result>(task: () => Promise<Result>): Promise<Result> =>
        this.runQueuedTask(this.persistenceTaskQueue, "persist", task),
    },
    assignment: new TaskQueue(),
    folderMutation: new TaskQueue(),
    preferencesSave: new TaskQueue(),
  };
  /** What the operation functions in `utils/` read and write through. */
  private readonly ctx: TagPickerOperationContext = {
    deps: this.deps,
    runtime: this.runtime,
    queues: this.queues,
    getSignal: () => this.signal,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getInputs: () => this.currentInputs,
    getSnapshot: () => this.getRenderSnapshot(),
    runQueuedTask: (queue, name, task) => this.runQueuedTask(queue, name, task),
    executeTask: (name, task) => this.executeTask(name, task),
  };

  setPickerMode = bindOp(this.ctx, setPickerMode);
  selectListMode = bindOp(this.ctx, selectListMode);
  setListMode = bindOp(this.ctx, setListMode);
  toggleFolderExpansion = bindOp(this.ctx, toggleFolderExpansion);
  isViewRowExpanded = bindOp(this.ctx, isViewRowExpanded);
  toggleViewRowExpansion = bindOp(this.ctx, toggleViewRowExpansion);
  openFavoriteAddMenu = bindOp(this.ctx, openFavoriteAddMenu);
  closeFavoriteAddMenu = bindOp(this.ctx, closeFavoriteAddMenu);
  setFavoriteAddMode = bindOp(this.ctx, setFavoriteAddMode);
  closeFavoriteAddPopout = bindOp(this.ctx, closeFavoriteAddPopout);
  openAutoTaggingManagerForTag = bindOp(this.ctx, openAutoTaggingManagerForTag);
  closeAutoTaggingManager = bindOp(this.ctx, closeAutoTaggingManager);
  togglePlusMenu = bindOp(this.ctx, togglePlusMenu);
  closePlusMenus = bindOp(this.ctx, closePlusMenus);
  setFocusedRowId = bindOp(this.ctx, setFocusedRowId);
  setMobileEditMode = bindOp(this.ctx, setMobileEditMode);
  openRowMenu = bindOp(this.ctx, openRowMenu);
  closeRowMenu = bindOp(this.ctx, closeRowMenu);
  setDragPosition = bindOp(this.ctx, setDragPosition);
  setNewEntryName = bindOp(this.ctx, setNewEntryName);
  setEditingTagName = bindOp(this.ctx, setEditingTagName);
  cancelRename = bindOp(this.ctx, cancelRename);
  focusSearch = bindOp(this.ctx, focusSearch);
  focusSearchWithoutScroll = bindOp(this.ctx, focusSearchWithoutScroll);
  setSearchElement = bindOp(this.ctx, setSearchElement);
  setTagListElement = bindOp(this.ctx, setTagListElement);
  setDragPreviewElement = bindOp(this.ctx, setDragPreviewElement);
  setDragPreviewTitleElement = bindOp(this.ctx, setDragPreviewTitleElement);
  setDragPreviewHintElement = bindOp(this.ctx, setDragPreviewHintElement);
  getSelectedNode = bindOp(this.ctx, getSelectedNode);
  isSpecialTag = bindOp(this.ctx, isSpecialTag);
  loadMoreServerTags = bindOp(this.ctx, loadMoreServerTags);
  handleTagListScroll = bindOp(this.ctx, handleTagListScroll);
  setLoadMoreSentinelElement = bindOp(this.ctx, setLoadMoreSentinelElement);
  setQuery = bindOp(this.ctx, setQuery);
  typeSearchText = bindOp(this.ctx, typeSearchText);
  refreshTree = bindOp(this.ctx, refreshTree);
  expandFoldersForSelectedItems = bindOp(
    this.ctx,
    expandFoldersForSelectedItems,
  );
  retryServerTagLoad = bindOp(this.ctx, retryServerTagLoad);
  addTagToFavoritesTop = bindOp(this.ctx, addTagToFavoritesTop);
  addViewToFavoritesTop = bindOp(this.ctx, addViewToFavoritesTop);
  initiateRootFavoriteCreation = bindOp(this.ctx, initiateRootFavoriteCreation);
  setEditingTag = bindOp(this.ctx, setEditingTag);
  confirmRename = bindOp(this.ctx, confirmRename);
  initiateChildCreation = bindOp(this.ctx, initiateChildCreation);
  cancelNewEntry = bindOp(this.ctx, cancelNewEntry);
  confirmNewEntry = bindOp(this.ctx, confirmNewEntry);
  requestDeleteItem = bindOp(this.ctx, requestDeleteItem);
  cancelPendingDeleteItem = bindOp(this.ctx, cancelPendingDeleteItem);
  requestRemoveMember = bindOp(this.ctx, requestRemoveMember);
  confirmPendingDeleteItem = bindOp(this.ctx, confirmPendingDeleteItem);
  handleDragStart = bindOp(this.ctx, handleDragStart);
  handleDragOver = bindOp(this.ctx, handleDragOver);
  handleSearchResultTagOrViewDragOver = bindOp(
    this.ctx,
    handleSearchResultTagOrViewDragOver,
  );
  handleSearchResultTagDragOver = bindOp(
    this.ctx,
    handleSearchResultTagDragOver,
  );
  handleSearchResultTagOrViewDragLeave = bindOp(
    this.ctx,
    handleSearchResultTagOrViewDragLeave,
  );
  handleDragLeave = bindOp(this.ctx, handleDragLeave);
  handleListDragOver = bindOp(this.ctx, handleListDragOver);
  handleHeaderDragOver = bindOp(this.ctx, handleHeaderDragOver);
  handleDragEnd = bindOp(this.ctx, handleDragEnd);
  handleListDrop = bindOp(this.ctx, handleListDrop);
  handleSearchResultTagOrViewDrop = bindOp(
    this.ctx,
    handleSearchResultTagOrViewDrop,
  );
  handleSearchResultTagDrop = bindOp(this.ctx, handleSearchResultTagDrop);
  handleDrop = bindOp(this.ctx, handleDrop);
  handleKeyboardEvent = bindOp(this.ctx, handleKeyboardEvent);
  closePopout = bindOp(this.ctx, closePopout);
  startRowDrag = bindOp(this.ctx, startRowDrag);
  endRowDrag = bindOp(this.ctx, endRowDrag);
  dragOverRow = bindOp(this.ctx, dragOverRow);
  dragLeaveRow = bindOp(this.ctx, dragLeaveRow);
  dropOnRow = bindOp(this.ctx, dropOnRow);
  selectTagRow = bindOp(this.ctx, selectTagRow);
  selectViewRow = bindOp(this.ctx, selectViewRow);
  deleteOrRemoveNode = bindOp(this.ctx, deleteOrRemoveNode);
  cancelEntryEdit = bindOp(this.ctx, cancelEntryEdit);
  confirmEntryEdit = bindOp(this.ctx, confirmEntryEdit);
  runTagMenuAction = bindOp(this.ctx, runTagMenuAction);
  runViewMenuAction = bindOp(this.ctx, runViewMenuAction);
  runResourcePickerRowMenuAction = bindOp(
    this.ctx,
    runResourcePickerRowMenuAction,
  );
  runRowMenuItem = bindOp(this.ctx, runRowMenuItem);
  selectResourcePickerRow = bindOp(this.ctx, selectResourcePickerRow);
  toggleResourcePickerRowExpansion = bindOp(
    this.ctx,
    toggleResourcePickerRowExpansion,
  );
  addFolderRowChild = bindOp(this.ctx, addFolderRowChild);
  leaveRow = bindOp(this.ctx, leaveRow);
  leaveSearchResultDropRow = bindOp(this.ctx, leaveSearchResultDropRow);
  chooseFavoriteAddMenuItem = bindOp(this.ctx, chooseFavoriteAddMenuItem);
  openFavoriteAddMenuFromEvent = bindOp(this.ctx, openFavoriteAddMenuFromEvent);
  toggleViewRowExpansionFromEvent = bindOp(
    this.ctx,
    toggleViewRowExpansionFromEvent,
  );
  addAutoTagRule = bindOp(this.ctx, addAutoTagRule);
  startMobileReorder = bindOp(this.ctx, startMobileReorder);

  hasDraggedSearchResult(event: React.DragEvent): boolean {
    return hasDraggedSearchResult(event);
  }

  canDropSearchResultOnTag(
    node: TagPickerTreeNode,
    event: React.DragEvent,
  ): boolean {
    return canDropSearchResultOnTag(this.ctx, node, event);
  }

  canDropSearchResultOnTagId(tagId: string, event: React.DragEvent): boolean {
    return canDropSearchResultOnTagId(this.ctx, tagId, event);
  }

  canDropSearchResultOnView(
    node: TagPickerTreeNode,
    event: React.DragEvent,
  ): boolean {
    return canDropSearchResultOnView(this.ctx, node, event);
  }

  canDropSearchResultOnTagOrView(
    node: TagPickerTreeNode,
    event: React.DragEvent,
  ): boolean {
    return canDropSearchResultOnTagOrView(this.ctx, node, event);
  }

  shouldEnableViewMode(snapshot = this.getRenderSnapshot()): boolean {
    return shouldEnableViewMode(this.ctx, snapshot);
  }

  shouldShowListModeToggle(snapshot = this.getRenderSnapshot()): boolean {
    return shouldShowListModeToggle(this.ctx, snapshot);
  }

  getTagOwnerUserId(tagId: string): string | undefined {
    return getTagOwnerUserId(this.ctx, tagId);
  }

  getSharedTagOwnerView(
    tagId: string,
    snapshot = this.getRenderSnapshot(),
  ): ViewListItem | undefined {
    return getSharedTagOwnerView(this.ctx, tagId, snapshot);
  }

  isAndTagView(view: ViewListItem): boolean {
    return isAndTagView(view);
  }

  getVisibleViews(snapshot = this.getRenderSnapshot()): ViewListItem[] {
    return getVisibleViews(this.ctx, snapshot);
  }

  getVisibleTagHitCount(): number {
    return getVisibleTagHitCount(this.ctx);
  }

  getVisibleViewHitCount(): number {
    return getVisibleViewHitCount(this.ctx);
  }

  selectTagIds(tagIds: string[]) {
    return selectTagIds(this.ctx, tagIds);
  }

  selectView(view: ViewListItem) {
    return selectView(this.ctx, view);
  }

  selectViewById(viewId: string) {
    return selectViewById(this.ctx, viewId);
  }

  getViewById(
    viewId: string,
    snapshot = this.getRenderSnapshot(),
  ): ViewListItem | undefined {
    return getViewById(this.ctx, viewId, snapshot);
  }

  isFavoriteMember(id: string, type: FolderMemberType): boolean {
    return isFavoriteMember(this.ctx, id, type);
  }

  createTagByName(
    name: string,
    type: "tag" | "folder" = "tag",
    options: {
      insertAtTop?: boolean;
      selectCreatedTag?: boolean;
      parentFolderId?: string;
      addToFavoritesList?: boolean;
    } = {},
  ) {
    return createTagByName(this.ctx, name, type, options);
  }

  selectTag(tagNode: TagPickerTreeNode) {
    return selectTag(this.ctx, tagNode);
  }

  unSelectTag(tagNode: TagPickerTreeNode) {
    return unSelectTag(this.ctx, tagNode);
  }

  getViewMenuActions(
    view: ViewListItem,
    snapshot = this.getRenderSnapshot(),
  ): ResourceRowMenuAction[] {
    return getViewMenuActions(this.ctx, view, snapshot);
  }

  private runQueuedTask<Result>(
    queue: TaskQueue,
    name: TaskName<TagPickerLogicState>,
    task: () => Promise<Result>,
  ): Promise<Result> {
    return queue.run(async () => {
      if (this.signal.aborted) return task();
      let pending: Promise<Result> | undefined;
      await this.executeTask(name, async () => {
        pending = Promise.resolve().then(task);
        await pending;
      });
      if (pending == null) {
        throw new Error("Queued tag picker task did not start");
      }
      return pending;
    });
  }

  private getRenderSnapshot(): TagPickerRenderSnapshot {
    return {
      state: this.state,
      props: this.currentInputs,
      globalState: this.deps.globalLogic.state,
      tags: this.deps.globalLogic.plugins.tags.state,
      views: this.deps.globalLogic.plugins.views.state,
    };
  }

  constructor(
    deps: TagPickerLogicDependencies & {
      initialInputs: TagPickerLogicProps;
    },
  ) {
    super({
      deps,
      initialState: createInitialTagPickerState(deps.initialInputs),
    });
  }

  shouldEnableListModeToggle(snapshot = this.getRenderSnapshot()): boolean {
    return shouldEnableListModeToggle(snapshot);
  }

  protected setState(updates: Partial<TagPickerLogicState>): void {
    const previousQuery = this.state.query;
    const wasAddPinned = this.isRootFavoriteAddPinned();
    // The search field shows each write to `query`.
    super.setState(
      updates.query === undefined
        ? updates
        : { ...updates, searchText: updates.query },
    );
    if (this.state.query !== previousQuery) {
      this.currentInputs.onQueryChange?.(this.state.query);
    }
    const isAddPinned = this.isRootFavoriteAddPinned();
    if (isAddPinned !== wasAddPinned) {
      this.currentInputs.onFavoriteAddPinnedChange?.(isAddPinned);
    }
  }

  private isRootFavoriteAddPinned(): boolean {
    return (
      this.state.favoriteAddFolderId == null &&
      (this.state.favoriteAddMenuTarget != null ||
        this.state.favoriteAddMode != null)
    );
  }

  get selectedTagIds(): Set<string> {
    return this.getSelectedTagIds(this.getRenderSnapshot());
  }

  getSelectedTagIds(snapshot = this.getRenderSnapshot()): Set<string> {
    return getSelectedTagIds(snapshot);
  }

  getVisibleNodes(snapshot = this.getRenderSnapshot()): TagPickerTreeNode[] {
    return getVisibleNodes(snapshot);
  }

  getTagEntityById(
    tagId: string,
    snapshot = this.getRenderSnapshot(),
  ): TagEntity | undefined {
    return getTagEntityById(tagId, snapshot);
  }

  getViewTagIds(view: ViewListItem): string[] {
    return getViewTagIds(view);
  }

  getViewTagEntities(
    view: ViewListItem,
    snapshot = this.getRenderSnapshot(),
  ): TagEntity[] {
    return getViewTagEntities(view, snapshot);
  }

  protected async onInitialize() {
    this.currentInputs.onSearchHandleChange?.({
      handleKeyboardEvent: this.handleKeyboardEvent,
      openFavoriteAddMenu: this.openFavoriteAddMenu,
      setSearchElement: this.setSearchElement,
    });
    if (this.currentInputs.query !== undefined) {
      this.setQuery(this.currentInputs.query);
    }
    if (this.currentInputs.initialQuery !== undefined) {
      this.setQuery(this.currentInputs.initialQuery);
    }
    if (
      (this.currentInputs.displayContext === "editor" ||
        this.currentInputs.displayContext === "editorFooter") &&
      this.currentInputs.editorInstanceId
    ) {
      this.listen(this.currentInputs.events, (event) => {
        if (
          event.type === "tagPickerKeyDown" &&
          event.editorInstanceId === this.currentInputs.editorInstanceId
        ) {
          this.handleKeyboardEvent({
            key: event.key,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
          } as React.KeyboardEvent<HTMLInputElement>);
        }
      });
    }

    await loadInitialPickerData(this.ctx);
  }

  protected async onCleanup(): Promise<void> {
    cleanupTagPicker(this.ctx);
  }

  protected onInputsChange(previous: TagPickerLogicProps): void {
    applyPickerInputsChange(this.ctx, previous);
  }
}
