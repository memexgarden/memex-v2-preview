import { Logic } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/types'
import type { Placement } from '@/features/core/ui/components/overlay'
import type { TaskName, TaskState } from '@app/common/features/core/logic/logic'
import {
    pushOrderedItem,
    insertOrderedItemBeforeIndex,
    OrderedItem,
    DEFAULT_SPACE_BETWEEN,
    DEFAULT_KEY,
} from '../utils'
import { TaskQueue } from '@/utils/tasks'
import { ExtUIContextType } from '@/ui-scripts/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { createTagReferenceId } from '@app/common/features/annotations/types'
import type { ResourcePickerRow } from '@/features/resource-picker/types'
import type { ResourceRowMenuAction } from '@/features/core/ui/components/resource-row'
import type {
    ViewExpression,
    ViewListItem,
} from '@app/common/features/views/types'
import {
    collectViewExpressionTagIds,
    getViewExpressionFamily,
} from '@app/common/features/views/types'
import {
    FOLDER_MEMBER_DRAG_MIME_TYPE,
    SEARCH_RESULT_DRAG_MIME_TYPE,
    type FolderMemberDragPayload,
    parseFolderMemberDragPayload,
    parseSearchResultDragPayload,
} from '@/features/tag-picker/drag-drop'
import type { FolderMemberType } from '@app/common/features/tag-picker/types'
import type { TagPickerSearchHandle } from '../types'
import {
    shouldEnableListModeToggle,
    getAvailableTagFolders,
    getAvailableViews,
    isAddToContentContext,
    getRootFolderId,
    getViewTagIds,
    getViewTagEntities,
    isSpecialFolderId,
    getTagEntityById,
    getSelectedTagIds,
} from './tree-model'
import { getVisibleNodes } from './visible-nodes'
import { waitForNextPaint } from '@/utils/wait-for-next-paint'
import {
    getListKeyboardMove,
    isListKeyboardKey,
    scrollHighlightedRowIntoView,
} from '@/features/core/utils/list-keyboard'

let nextTagPickerListId = 0
const TAG_PICKER_SERVER_PAGE_SIZE = 50
const TAG_PICKER_SERVER_SEARCH_DEBOUNCE_MS = 200
const TAG_PICKER_SCROLL_LOAD_MORE_THRESHOLD_PX = 64
import type { TagPickerRenderSnapshot } from './tree-model'
import { TAG_PICKER_RECENT_TAG_LIMIT } from './tree-model'
import { BotIcon, SquarePenIcon } from '@/features/icons'

export type TagPickerListMode = 'lastUsed' | 'favourites'

export interface TagPickerFrozenListOrder {
    recentTagIds: string[]
    pinnedSelectedTagIds: string[]
}

export type TagPickerTagEntity = TagEntity & {
    type?: 'tag' | 'folder'
    location?: Array<{ parent_id: string; position: number }>
}

export interface TagPickerContentEntityCache {
    resolveCurrentContentEntity?: () => ContentEntity | undefined
    buildLoadedContentEntityCacheEntries: (
        entities: ContentEntity[],
    ) => Array<[string, ContentEntity]>
}

export interface TagPickerTreeNode {
    id: string
    rowId: string
    name: string
    type: 'tag' | 'folder' | 'view' | 'create-tag' | 'create-folder'
    user_id?: string
    isExpanded: boolean
    isEmpty?: boolean
    depth: number
    parent_id: string
    position: number
    /** Tag on the content being tagged, shown above the favourites tree it is not part of. */
    isPinnedSelection?: boolean
}

export interface TagPickerLogicState {
    /** The text in the search field. It is ahead of `query` until the typed text is painted. */
    searchText: string
    /** The text the list filters by. */
    query: string
    loadState: TaskState
    loadError: string | null
    /** Ordered tag IDs returned by `search_user_tags` for the current query. */
    serverTagIds: string[] | null
    /** Whether `search_user_tags` has more pages for the current query. */
    serverTagsHasMore: boolean
    /** Load state for paginated/searched tag fetches (`search_user_tags`). */
    serverTagsLoadState: TaskState
    /** User-facing error message when `search_user_tags` fails. */
    serverTagsLoadError: string | null
    isLoadingMoreServerTags: boolean
    viewLoadState: TaskState
    viewLoadError: string | null
    preferencesState: TaskState
    preferencesError: string | null
    assignTagsState: TaskState
    assignTagsError: string | null
    mutateFolderState: TaskState
    mutateFolderError: string | null
    savePreferencesState: TaskState
    savePreferencesError: string | null
    persistState: TaskState
    persistError: string | null
    mutateTreeState: TaskState
    mutateTreeError: string | null
    pickerMode: 'tags' | 'views'
    listMode: TagPickerListMode
    recentTagIds: string[]
    /**
     * The list order as it was before the first tag change since the picker
     * opened or the search was cleared. Selecting a tag keeps its row in place.
     */
    frozenListOrder: TagPickerFrozenListOrder | null
    views: ViewListItem[]
    isMobileEditMode: boolean
    rowMenuRowId?: string
    rowMenuTarget?: HTMLElement
    editingTagId?: string
    editingRowId?: string
    editingTagName?: string
    expandedFolders: Record<string, boolean>
    expandedViewRows: Record<string, boolean>
    draggedItem?: {
        id: string
        name: string
        parent_id: string
        type: 'tag' | 'folder' | 'view' | 'create-tag' | 'create-folder'
    }
    dropTargetRowId?: string
    dropPosition?: 'inside' | 'before' | 'after'
    dropDepth?: number
    creatingInFolderId?: string
    creatingType?: 'tag' | 'folder'
    creatingAtTop?: boolean
    newEntryName?: string
    focusedRowId?: string
    openPlusMenuFolderIds: Set<string>
    favoriteAddMode?: 'tag' | 'view'
    favoriteAddMenuTarget?: HTMLElement
    favoriteAddPopoutTarget?: HTMLElement
    favoriteAddFolderId?: string
    autoTaggingManagerInitialAddTagId: string | null
    isCopying: boolean
    dragPosition?: { x: number; y: number }
    pendingDeleteItem?: {
        id: string
        name: string
        type: 'tag' | 'folder'
        folderId?: string
    }
    deletePendingItemState: TaskState
    deletePendingItemError: string | null
}

export type TagPickerLogicDependencies = Pick<
    ExtUIContextType,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>

export interface TagPickerLogicProps extends Omit<
    ExtUIContextType,
    'services' | 'globalLogic' | 'globalState' | 'bgModules' | 'storage'
> {
    contentEntityCache?: TagPickerContentEntityCache
    contentIds?: string[]
    onEscape?: () => void
    onSelect?: (tag: TagEntity) => void
    displayContext?: 'editor' | 'editorFooter' | 'searchFilters'
    readOnly?: boolean
    editorInstanceId?: string
    initialQuery?: string
    /** Search text owned by a consumer with its own search field; it follows this value. */
    query?: string
    /** Reports every change of the search text, also the picker's own resets. */
    onQueryChange?: (query: string) => void
    /** Hands a consumer with its own search field the handle that drives the picker, and `null` on cleanup. */
    onSearchHandleChange?: (handle: TagPickerSearchHandle | null) => void
    /** Reports whether the root "add favourite" menu or popout is open, so the owner keeps its add control visible. */
    onFavoriteAddPinnedChange?: (pinned: boolean) => void
    targetRef?: HTMLElement | null
    virtualReference?: { getBoundingClientRect: () => DOMRect }
    placement?: Placement
    onNavigate?: (key: string) => void
    libraryResources?: LibraryResourceSnapshot
    tagEntities?: Record<string, TagPickerTagEntity>
    selectedTagIds?: string[]
    selectedViewId?: string
    selectCreatedTags?: boolean
    showListModeToggle?: boolean
    forcedListMode?: TagPickerListMode
    onEditTag?: (tag: TagEntity) => void
    onSelectViewId?: (viewId: string) => void | Promise<void>
    onAddViewToAIChat?: (view: ViewListItem) => void
    onEditView?: (view: ViewListItem) => void
    onDropSearchResultOnTag?: (params: {
        contentId: string
        tagId: string
        tagName: string
    }) => void | Promise<void>
    onDropSearchResultOnTags?: (params: {
        contentId: string
        tagIds: string[]
        viewId?: string
    }) => void | Promise<void>
    hideFolders?: boolean
    favoriteAddViews?: ViewListItem[]
    initialFavoriteAddMode?: TagPickerLogicState['favoriteAddMode']
    initialFavoriteAddFolderId?: string
    onFavoriteAddComplete?: () => void
    canUseNamedEntities?: boolean
    fullscreen?: boolean
    onAddAutoTagRule?: (tagId: string) => void
}

interface TagPickerMobileDragState {
    pointerId: number
    sourceRowId: string
    targetRowId?: string
    handle: HTMLElement
}

export class TagPickerLogic extends Logic<
    TagPickerLogicDependencies & { initialInputs: TagPickerLogicProps },
    TagPickerLogicState
> {
    private dragOpenTimeout?: ReturnType<typeof setTimeout>
    private isTypedSearchScheduled = false
    private latestServerTagSearchRequestId = 0
    private pendingServerTagSearchTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private serverTagsOffset = 0
    private loadMoreSentinelElement: HTMLDivElement | null = null
    private loadMoreIntersectionObserver: IntersectionObserver | null = null
    private searchElement: HTMLInputElement | null = null
    private tagListElement: HTMLDivElement | null = null
    /** Prefix of the row element ids, unique per picker, for the search field's `aria-activedescendant`. */
    readonly rowElementIdPrefix = `tag-picker-${++nextTagPickerListId}`
    private dragPreviewElement: HTMLDivElement | null = null
    private dragPreviewTitleElement: HTMLSpanElement | null = null
    private dragPreviewHintElement: HTMLSpanElement | null = null
    private mobileDragState: TagPickerMobileDragState | null = null
    // Queue ONLY for tree structure mutations (move, reorder, create in folder, rename, delete)
    // Tag selection/unselection does NOT use this queue - they run sequentially but independently
    private treeMutationTaskQueue = new TaskQueue()
    private readonly treeMutationQueue = {
        run: <Result>(task: () => Promise<Result>): Promise<Result> =>
            this.runQueuedTask(this.treeMutationTaskQueue, 'mutateTree', task),
    }
    private persistenceTaskQueue = new TaskQueue()
    private readonly persistenceQueue = {
        run: <Result>(task: () => Promise<Result>): Promise<Result> =>
            this.runQueuedTask(this.persistenceTaskQueue, 'persist', task),
    }
    private readonly assignmentQueue = new TaskQueue()
    private readonly folderMutationQueue = new TaskQueue()
    private readonly preferencesSaveQueue = new TaskQueue()

    private runQueuedTask<Result>(
        queue: TaskQueue,
        name: TaskName<TagPickerLogicState>,
        task: () => Promise<Result>,
    ): Promise<Result> {
        return queue.run(async () => {
            if (this.signal.aborted) return task()
            let pending: Promise<Result> | undefined
            await this.executeTask(name, async () => {
                pending = Promise.resolve().then(task)
                await pending
            })
            if (pending == null) {
                throw new Error('Queued tag picker task did not start')
            }
            return pending
        })
    }

    private getRenderSnapshot(): TagPickerRenderSnapshot {
        return {
            state: this.state,
            props: this.currentInputs,
            globalState: this.deps.globalLogic.state,
            tags: this.deps.globalLogic.plugins.tags.state,
            views: this.deps.globalLogic.plugins.views.state,
        }
    }

    private assignTagToContentEntities = async (
        tagId: string,
        tagName: string | undefined,
        contentIds: string[],
    ): Promise<void> => {
        if (contentIds.length === 0) {
            return
        }
        await this.runQueuedTask(
            this.assignmentQueue,
            'assignTags',
            async () => {
                await Promise.all(
                    contentIds.map((contentId) =>
                        this.deps.globalLogic.plugins.tags.addTagForContentEntity(
                            {
                                tagId,
                                name: tagName,
                                contentId,
                            },
                        ),
                    ),
                )
            },
        )
    }

    private handleDragKeyDown = (e: KeyboardEvent) => {
        if (
            e.key === 'Shift' &&
            !this.state.isCopying &&
            this.state.draggedItem?.type === 'tag'
        ) {
            this.setState({ isCopying: true })
        }
    }

    private handleDragKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'Shift' && this.state.isCopying) {
            this.setState({ isCopying: false })
        }
    }

    private getDraggedFolderMemberPayload(
        event: React.DragEvent,
    ): FolderMemberDragPayload | undefined {
        if (typeof event.dataTransfer?.getData !== 'function') {
            return undefined
        }

        return parseFolderMemberDragPayload(
            event.dataTransfer.getData(FOLDER_MEMBER_DRAG_MIME_TYPE),
        )
    }

    private hasDraggedFolderMember(event: React.DragEvent): boolean {
        return Array.from(event.dataTransfer?.types ?? []).includes(
            FOLDER_MEMBER_DRAG_MIME_TYPE,
        )
    }

    hasDraggedSearchResult(event: React.DragEvent): boolean {
        return Array.from(event.dataTransfer?.types ?? []).includes(
            SEARCH_RESULT_DRAG_MIME_TYPE,
        )
    }

    private getDraggedSearchResultContentId(
        event: React.DragEvent,
    ): string | undefined {
        if (typeof event.dataTransfer?.getData !== 'function') {
            return undefined
        }

        return parseSearchResultDragPayload(
            event.dataTransfer.getData(SEARCH_RESULT_DRAG_MIME_TYPE),
        )?.contentId
    }

    canDropSearchResultOnTag(
        node: TagPickerTreeNode,
        event: React.DragEvent,
    ): boolean {
        return (
            node.type === 'tag' &&
            this.canDropSearchResultOnTagId(node.id, event)
        )
    }

    canDropSearchResultOnTagId(tagId: string, event: React.DragEvent): boolean {
        return (
            !this.currentInputs.readOnly &&
            this.hasDraggedSearchResult(event) &&
            this.getTagEntityById(tagId) != null
        )
    }

    canDropSearchResultOnView(
        node: TagPickerTreeNode,
        event: React.DragEvent,
    ): boolean {
        if (
            node.type !== 'view' ||
            this.currentInputs.readOnly ||
            !this.hasDraggedSearchResult(event)
        ) {
            return false
        }

        const view = this.getViewById(node.id)
        return view != null && this.getViewTagIds(view).length > 0
    }

    canDropSearchResultOnTagOrView(
        node: TagPickerTreeNode,
        event: React.DragEvent,
    ): boolean {
        return (
            this.canDropSearchResultOnTag(node, event) ||
            this.canDropSearchResultOnView(node, event)
        )
    }

    private addDraggedFolderMemberToFolder = async (
        payload: FolderMemberDragPayload,
        folderId: string,
    ): Promise<void> => {
        await this.runQueuedTask(
            this.folderMutationQueue,
            'mutateFolder',
            async () => {
                await this.deps.globalLogic.plugins.tags.addViewToFolder({
                    folderId,
                    viewId: payload.viewId,
                })
            },
        )
    }

    private isReorderingDisabled(): boolean {
        return this.currentInputs.hideFolders === true
    }

    constructor(
        deps: TagPickerLogicDependencies & {
            initialInputs: TagPickerLogicProps
        },
    ) {
        super({
            deps,
            initialState: {
                searchText: deps.initialInputs.query ?? '',
                query: deps.initialInputs.query ?? '',
                loadState: 'pristine',
                loadError: null,
                serverTagIds: null,
                serverTagsHasMore: false,
                serverTagsLoadState: 'pristine',
                serverTagsLoadError: null,
                isLoadingMoreServerTags: false,
                viewLoadState: 'pristine',
                viewLoadError: null,
                preferencesState: 'pristine',
                preferencesError: null,
                assignTagsState: 'pristine',
                assignTagsError: null,
                mutateFolderState: 'pristine',
                mutateFolderError: null,
                savePreferencesState: 'pristine',
                savePreferencesError: null,
                persistState: 'pristine',
                persistError: null,
                mutateTreeState: 'pristine',
                mutateTreeError: null,
                pickerMode: 'tags',
                listMode: deps.initialInputs.forcedListMode ?? 'favourites',
                recentTagIds: [],
                frozenListOrder: null,
                views: [],
                isMobileEditMode: false,
                expandedFolders: {},
                expandedViewRows: {},
                openPlusMenuFolderIds: new Set(),
                favoriteAddMode: deps.initialInputs.initialFavoriteAddMode,
                favoriteAddFolderId:
                    deps.initialInputs.initialFavoriteAddFolderId,
                autoTaggingManagerInitialAddTagId: null,
                isCopying: false,
                deletePendingItemState: 'pristine',
                deletePendingItemError: null,
            },
        })
    }

    setPickerMode = (pickerMode: TagPickerLogicState['pickerMode']) => {
        if (pickerMode === 'views' && !this.shouldEnableViewMode()) {
            return
        }
        this.setState({ pickerMode })
    }

    shouldEnableViewMode(snapshot = this.getRenderSnapshot()): boolean {
        return (
            snapshot.props.displayContext === 'searchFilters' &&
            Boolean(snapshot.props.contentIds?.length)
        )
    }

    shouldEnableListModeToggle(snapshot = this.getRenderSnapshot()): boolean {
        return shouldEnableListModeToggle(snapshot)
    }

    shouldShowListModeToggle(snapshot = this.getRenderSnapshot()): boolean {
        return (
            snapshot.props.forcedListMode == null &&
            this.shouldEnableListModeToggle(snapshot)
        )
    }

    selectListMode = (listMode: TagPickerListMode) => {
        this.setListMode(
            listMode === this.state.listMode
                ? listMode === 'lastUsed'
                    ? 'favourites'
                    : 'lastUsed'
                : listMode,
        )
    }

    setListMode = (listMode: TagPickerListMode) => {
        this.setState({ listMode })
        void this.runQueuedTask(
            this.preferencesSaveQueue,
            'savePreferences',
            () => this.deps.bgModules.tagPicker.setListMode({ listMode }),
        ).catch((error) =>
            this.deps.services.logger.warn(
                'Failed to persist tag picker mode',
                { error },
            ),
        )
    }

    toggleFolderExpansion = (folderId: string) => {
        const expandedFolders = { ...this.state.expandedFolders }
        if (expandedFolders[folderId]) {
            delete expandedFolders[folderId]
        } else {
            expandedFolders[folderId] = true
        }
        this.setState({ expandedFolders })
    }

    isViewRowExpanded = (
        rowId: string,
        snapshot = this.getRenderSnapshot(),
    ): boolean => snapshot.state.expandedViewRows[rowId] === true

    toggleViewRowExpansion = (rowId: string) => {
        const expandedViewRows = { ...this.state.expandedViewRows }
        if (expandedViewRows[rowId]) {
            delete expandedViewRows[rowId]
        } else {
            expandedViewRows[rowId] = true
        }
        this.setState({ expandedViewRows })
    }

    protected setState(updates: Partial<TagPickerLogicState>): void {
        const previousQuery = this.state.query
        const wasAddPinned = this.isRootFavoriteAddPinned()
        // The search field shows each write to `query`.
        super.setState(
            updates.query === undefined
                ? updates
                : { ...updates, searchText: updates.query },
        )
        if (this.state.query !== previousQuery) {
            this.currentInputs.onQueryChange?.(this.state.query)
        }
        const isAddPinned = this.isRootFavoriteAddPinned()
        if (isAddPinned !== wasAddPinned) {
            this.currentInputs.onFavoriteAddPinnedChange?.(isAddPinned)
        }
    }

    private isRootFavoriteAddPinned(): boolean {
        return (
            this.state.favoriteAddFolderId == null &&
            (this.state.favoriteAddMenuTarget != null ||
                this.state.favoriteAddMode != null)
        )
    }

    openFavoriteAddMenu = (target: HTMLElement, folderId?: string) => {
        this.setState({
            favoriteAddMode: undefined,
            favoriteAddMenuTarget: target,
            favoriteAddPopoutTarget: target,
            favoriteAddFolderId: folderId,
        })
    }

    closeFavoriteAddMenu = () => {
        this.setState({ favoriteAddMenuTarget: undefined })
    }

    setFavoriteAddMode = (
        favoriteAddMode: TagPickerLogicState['favoriteAddMode'],
    ) => {
        this.setState({
            favoriteAddMode,
            favoriteAddMenuTarget: undefined,
            creatingInFolderId: undefined,
            creatingType: undefined,
            creatingAtTop: undefined,
            newEntryName: undefined,
            editingTagId: undefined,
            editingRowId: undefined,
        })
    }

    closeFavoriteAddPopout = () => {
        this.setState({
            favoriteAddMode: undefined,
            favoriteAddMenuTarget: undefined,
            favoriteAddPopoutTarget: undefined,
            favoriteAddFolderId: undefined,
            query: '',
        })
    }

    openAutoTaggingManagerForTag = (tagId: string) => {
        this.setState({ autoTaggingManagerInitialAddTagId: tagId })
    }

    closeAutoTaggingManager = () => {
        this.setState({ autoTaggingManagerInitialAddTagId: null })
    }

    private usesStaticTagSource(snapshot = this.getRenderSnapshot()): boolean {
        return (
            snapshot.props.libraryResources != null ||
            snapshot.props.tagEntities != null
        )
    }

    private collectContextualTagIdsToHydrate(): string[] {
        const ids = new Set<string>()
        for (const tagId of this.getSelectedTagIds()) {
            ids.add(tagId)
        }
        for (const tagId of this.state.recentTagIds) {
            ids.add(tagId)
        }
        if (this.currentInputs.hideFolders !== true) {
            for (const folder of Object.values(this.getAvailableTagFolders())) {
                for (const member of folder.members) {
                    if (member.type === 'tag') {
                        ids.add(member.id)
                    }
                }
            }
        }
        return Array.from(ids)
    }

    private hydrateMissingContextualTagEntities = async (): Promise<void> => {
        const signal = this.signal
        if (signal.aborted || this.usesStaticTagSource()) {
            return
        }
        const tagIds = this.collectContextualTagIdsToHydrate()
        if (tagIds.length === 0) {
            return
        }
        try {
            await this.deps.globalLogic.plugins.tags.ensureTagEntitiesLoaded(
                tagIds,
            )
        } catch (error) {
            if (!signal.aborted) {
                const errorMessage = 'Could not load some tags'
                if (this.state.serverTagsLoadError == null) {
                    this.setState({
                        serverTagsLoadState: 'error',
                        serverTagsLoadError: errorMessage,
                    })
                }
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: errorMessage,
                })
                this.deps.services.logger.error(
                    'Failed to hydrate contextual tag entities',
                    { error },
                )
            }
        }
    }

    private loadServerTags = async (params: {
        query: string
        append?: boolean
    }): Promise<void> => {
        const signal = this.signal
        if (signal.aborted || this.usesStaticTagSource()) {
            return
        }
        if (this.pendingServerTagSearchTimeout != null) {
            clearTimeout(this.pendingServerTagSearchTimeout)
            this.pendingServerTagSearchTimeout = null
        }

        const append = params.append === true
        const requestId = ++this.latestServerTagSearchRequestId
        const offset = append ? this.serverTagsOffset : 0

        this.setState({
            serverTagsLoadState: 'running',
            serverTagsLoadError: null,
            isLoadingMoreServerTags: append,
        })

        let result: { tags: TagEntity[]; hasMore: boolean }
        try {
            result = await this.deps.globalLogic.plugins.tags.searchUserTags({
                query: params.query,
                limit: TAG_PICKER_SERVER_PAGE_SIZE,
                offset,
            })
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'tag-picker:search-user-tags',
                    errorClass: 'yellow',
                },
            })
            if (requestId === this.latestServerTagSearchRequestId) {
                const errorMessage = 'Could not load tags'
                this.setState({
                    serverTagsLoadState: 'error',
                    serverTagsLoadError: errorMessage,
                    isLoadingMoreServerTags: false,
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: errorMessage,
                })
            }
            throw error
        }

        if (
            signal.aborted ||
            requestId !== this.latestServerTagSearchRequestId
        ) {
            return
        }

        const pageTagIds = result.tags.map((tag) => tag.id)
        const nextServerTagIds = append
            ? Array.from(
                  new Set([...(this.state.serverTagIds ?? []), ...pageTagIds]),
              )
            : pageTagIds
        this.serverTagsOffset = offset + pageTagIds.length

        this.setState({
            serverTagIds: nextServerTagIds,
            serverTagsHasMore: result.hasMore,
            serverTagsLoadState: 'success',
            serverTagsLoadError: null,
            isLoadingMoreServerTags: false,
        })

        if (
            !this.isTouchMode() &&
            !append &&
            this.state.query.trim().length > 0
        ) {
            this.syncFocusedRowForQuery(this.state.query)
        }
    }

    private scheduleServerTagSearch(query: string): void {
        this.latestServerTagSearchRequestId += 1
        if (this.pendingServerTagSearchTimeout != null) {
            clearTimeout(this.pendingServerTagSearchTimeout)
        }
        this.pendingServerTagSearchTimeout = setTimeout(() => {
            this.pendingServerTagSearchTimeout = null
            void this.loadServerTags({ query, append: false }).catch(
                () => undefined,
            )
        }, TAG_PICKER_SERVER_SEARCH_DEBOUNCE_MS)
    }

    loadMoreServerTags = async (): Promise<void> => {
        if (
            this.signal.aborted ||
            this.usesStaticTagSource() ||
            !this.state.serverTagsHasMore ||
            this.state.isLoadingMoreServerTags ||
            this.state.serverTagsLoadState === 'running' ||
            this.state.serverTagsLoadState === 'pristine'
        ) {
            return
        }
        try {
            await this.loadServerTags({
                query: this.state.query.trim(),
                append: true,
            })
        } catch {
            // Captured and surfaced in state by loadServerTags.
        }
    }

    retryServerTagLoad = (): void => {
        if (this.state.loadState === 'error') {
            void this.refreshTree({ force: false }).catch(() => undefined)
            return
        }
        void this.loadServerTags({
            query: this.state.query.trim(),
            append: false,
        }).catch(() => undefined)
    }

    handleTagListScroll = (event: React.UIEvent<HTMLDivElement>): void => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        if (
            scrollHeight - scrollTop - clientHeight <=
            TAG_PICKER_SCROLL_LOAD_MORE_THRESHOLD_PX
        ) {
            void this.loadMoreServerTags()
        }
    }

    setLoadMoreSentinelElement = (element: HTMLDivElement | null): void => {
        if (this.loadMoreSentinelElement === element) {
            return
        }
        this.loadMoreIntersectionObserver?.disconnect()
        this.loadMoreIntersectionObserver = null
        this.loadMoreSentinelElement = element
        if (
            element == null ||
            this.signal.aborted ||
            typeof IntersectionObserver === 'undefined'
        ) {
            return
        }
        const root = element.closest('[data-slot="scroll-area-viewport"]')
        this.loadMoreIntersectionObserver = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    void this.loadMoreServerTags()
                }
            },
            {
                root: root instanceof Element ? root : null,
                rootMargin: '0px 0px 80px 0px',
            },
        )
        this.loadMoreIntersectionObserver.observe(element)
    }

    refreshTree = async (options: { force?: boolean } = { force: false }) => {
        const signal = this.signal
        if (this.usesStaticTagSource()) {
            this.setState({
                loadState: 'success',
                loadError: null,
                serverTagsLoadState: 'success',
                serverTagsLoadError: null,
                serverTagsHasMore: false,
            })
            this.expandFoldersForSelectedItems()
            return
        }

        const errors: unknown[] = []
        await this.executeTask('load', async () => {
            try {
                const needsFolders =
                    this.currentInputs.hideFolders !== true &&
                    (options.force === true ||
                        this.deps.globalLogic.plugins.tags.state
                            .foldersLoadState !== 'success')
                const foldersPromise = needsFolders
                    ? this.deps.globalLogic.loadLibraryResourcesIntoGlobalCache(
                          { force: options.force },
                      )
                    : Promise.resolve()

                await Promise.all([
                    foldersPromise,
                    this.loadServerTags({
                        query: this.state.query.trim(),
                        append: false,
                    }),
                ])
                if (signal.aborted) {
                    return
                }
                await this.hydrateMissingContextualTagEntities()
            } catch (error) {
                errors.push(error)
                throw error
            }
        })
        if (signal.aborted) {
            return
        }
        // The load changed loadState; reveal the selected items in the tree.
        this.expandFoldersForSelectedItems()
        if (errors.length > 0) {
            throw errors[0]
        }
    }

    protected async onInitialize() {
        const signal = this.signal
        this.currentInputs.onSearchHandleChange?.({
            handleKeyboardEvent: this.handleKeyboardEvent,
            openFavoriteAddMenu: this.openFavoriteAddMenu,
            setSearchElement: this.setSearchElement,
        })
        if (this.currentInputs.query !== undefined) {
            this.setQuery(this.currentInputs.query)
        }
        if (this.currentInputs.initialQuery !== undefined) {
            this.setQuery(this.currentInputs.initialQuery)
        }
        if (
            (this.currentInputs.displayContext === 'editor' ||
                this.currentInputs.displayContext === 'editorFooter') &&
            this.currentInputs.editorInstanceId
        ) {
            this.listen(this.currentInputs.events, (event) => {
                if (
                    event.type === 'tagPickerKeyDown' &&
                    event.editorInstanceId ===
                        this.currentInputs.editorInstanceId
                ) {
                    this.handleKeyboardEvent({
                        key: event.key,
                        metaKey: event.metaKey,
                        ctrlKey: event.ctrlKey,
                    } as React.KeyboardEvent<HTMLInputElement>)
                }
            })
        }

        await Promise.all([
            this.hydratePickerPreferences().then(() => {
                if (!signal.aborted) {
                    return this.hydrateMissingContextualTagEntities()
                }
            }),
            this.refreshTree({ force: false }),
            this.loadViews(),
        ]).catch((error) => {
            this.deps.services.logger.error('Failed to initialize tag picker', {
                error,
            })
        })
        if (!signal.aborted) {
            this.expandFoldersForSelectedItems()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.isTypedSearchScheduled = false
        if (this.pendingServerTagSearchTimeout != null) {
            clearTimeout(this.pendingServerTagSearchTimeout)
            this.pendingServerTagSearchTimeout = null
        }
        this.loadMoreIntersectionObserver?.disconnect()
        this.loadMoreIntersectionObserver = null
        this.loadMoreSentinelElement = null
        this.currentInputs.onSearchHandleChange?.(null)
        this.removeMobileDragListeners()
        this.mobileDragState = null
        this.handleDragEnd()
    }

    protected onInputsChange(previous: TagPickerLogicProps): void {
        const inputs = this.currentInputs
        if (
            previous.query !== inputs.query &&
            inputs.query !== undefined &&
            inputs.query !== this.state.query
        ) {
            this.setQuery(inputs.query)
        }
        if (
            previous.initialQuery !== inputs.initialQuery &&
            inputs.initialQuery !== undefined
        ) {
            this.setQuery(inputs.initialQuery)
        }
        if (
            previous.selectedTagIds !== inputs.selectedTagIds ||
            previous.selectedViewId !== inputs.selectedViewId
        ) {
            this.expandFoldersForSelectedItems()
            void this.hydrateMissingContextualTagEntities()
        }
    }

    private async hydratePickerPreferences() {
        if (!this.shouldEnableListModeToggle()) {
            return
        }

        await this.executeTask('preferences', async () => {
            try {
                const preferences =
                    await this.deps.bgModules.tagPicker.getPreferences()
                const listMode =
                    this.currentInputs.forcedListMode ?? preferences.listMode
                this.setState({
                    listMode,
                    recentTagIds: preferences.recentTagIds,
                })
            } catch (error) {
                this.deps.services.logger.warn(
                    'Failed to load tag picker preferences',
                    { error },
                )
                throw error
            }
        })
    }

    private isAddToContentContext(
        snapshot = this.getRenderSnapshot(),
    ): boolean {
        return isAddToContentContext(snapshot)
    }

    expandFoldersForSelectedItems = () => {
        const isSearchFilters =
            this.currentInputs.displayContext === 'searchFilters'
        if (
            (!isSearchFilters && !this.isAddToContentContext()) ||
            this.currentInputs.hideFolders === true
        ) {
            return
        }

        const selectedTagIds = isSearchFilters
            ? new Set(this.currentInputs.selectedTagIds ?? [])
            : this.selectedTagIds
        const selectedViewId = isSearchFilters
            ? this.currentInputs.selectedViewId
            : undefined

        if (selectedTagIds.size === 0 && selectedViewId == null) {
            return
        }

        const tagFolders = this.getAvailableTagFolders()
        const rootFolderId = this.getRootFolderId()
        const foldersToExpand = new Set<string>()

        const collectMatchingAncestors = (
            folderId: string,
            ancestorFolderIds: string[],
        ) => {
            const folder = tagFolders[folderId]
            // A folder inside its own subtree would otherwise recurse forever.
            if (!folder || ancestorFolderIds.includes(folderId)) {
                return
            }

            for (const member of folder.members) {
                const shouldRevealMember =
                    (member.type === 'tag' && selectedTagIds.has(member.id)) ||
                    (member.type === 'view' && member.id === selectedViewId)

                if (shouldRevealMember) {
                    for (const ancestorFolderId of [
                        ...ancestorFolderIds,
                        folderId,
                    ]) {
                        if (ancestorFolderId !== rootFolderId) {
                            foldersToExpand.add(ancestorFolderId)
                        }
                    }
                    continue
                }

                if (member.type === 'folder') {
                    collectMatchingAncestors(member.id, [
                        ...ancestorFolderIds,
                        folderId,
                    ])
                }
            }
        }

        collectMatchingAncestors(rootFolderId, [])

        if (foldersToExpand.size === 0) {
            return
        }

        const expandedFolders = { ...this.state.expandedFolders }
        let didChange = false
        for (const folderId of foldersToExpand) {
            if (!expandedFolders[folderId]) {
                expandedFolders[folderId] = true
                didChange = true
            }
        }

        if (didChange) {
            this.setState({ expandedFolders })
        }
    }

    private loadViews = async () => {
        if (
            !this.shouldEnableListModeToggle() &&
            !this.shouldEnableViewMode()
        ) {
            return
        }
        const viewsPlugin = this.deps.globalLogic.plugins?.views
        if (
            typeof viewsPlugin?.loadViewsIntoCache !== 'function' &&
            typeof this.deps.bgModules.search?.listViews !== 'function'
        ) {
            this.setState({ viewLoadState: 'success' })
            this.expandFoldersForSelectedItems()
            return
        }

        const errors: unknown[] = []
        await this.executeTask('viewLoad', async () => {
            try {
                if (typeof viewsPlugin?.loadViewsIntoCache === 'function') {
                    await viewsPlugin.loadViewsIntoCache({ force: false })
                } else {
                    const output = await this.deps.bgModules.search.listViews(
                        {},
                    )
                    if (this.signal.aborted) return
                    this.setState({ views: output.views })
                }
            } catch (error) {
                errors.push(error)
                throw error
            }
        })
        // The load changed viewLoadState; reveal the selected view.
        this.expandFoldersForSelectedItems()
        if (errors.length > 0) {
            throw errors[0]
        }
    }

    get selectedTagIds(): Set<string> {
        return this.getSelectedTagIds(this.getRenderSnapshot())
    }

    getSelectedTagIds(snapshot = this.getRenderSnapshot()): Set<string> {
        return getSelectedTagIds(snapshot)
    }

    private getAvailableTagFolders(
        snapshot = this.getRenderSnapshot(),
    ): Record<string, LibraryResourceSnapshot['tagFolders'][number]> {
        return getAvailableTagFolders(snapshot)
    }

    getVisibleNodes(snapshot = this.getRenderSnapshot()): TagPickerTreeNode[] {
        return getVisibleNodes(snapshot)
    }

    getTagEntityById(
        tagId: string,
        snapshot = this.getRenderSnapshot(),
    ): TagEntity | undefined {
        return getTagEntityById(tagId, snapshot)
    }

    getTagOwnerUserId(tagId: string): string | undefined {
        const ownerUserId = this.getTagEntityById(tagId)?.user_id?.trim()
        return ownerUserId ? ownerUserId : undefined
    }

    getViewTagIds(view: ViewListItem): string[] {
        return getViewTagIds(view)
    }

    getViewTagEntities(
        view: ViewListItem,
        snapshot = this.getRenderSnapshot(),
    ): TagEntity[] {
        return getViewTagEntities(view, snapshot)
    }

    getSharedTagOwnerView(
        tagId: string,
        snapshot = this.getRenderSnapshot(),
    ): ViewListItem | undefined {
        const currentUserId = snapshot.globalState.user?.id?.trim()
        if (!currentUserId) {
            return undefined
        }

        return getAvailableViews(snapshot).find((view) => {
            return (
                (view.accessRole === 'viewer' ||
                    view.accessRole === 'writer') &&
                this.getViewTagIds(view).includes(tagId)
            )
        })
    }

    private getTagExpressionOperators(
        expression: ViewExpression,
    ): Array<'AND' | 'OR'> {
        if (expression.type === 'tag') {
            return []
        }
        if (expression.type === 'not') {
            return this.getTagExpressionOperators(expression.child)
        }
        if (expression.type !== 'group') {
            return []
        }

        if (
            getViewExpressionFamily(expression) === 'tag' &&
            collectViewExpressionTagIds(expression).length > 1
        ) {
            return [expression.operator]
        }

        const directTagCount = expression.children.filter(
            (child) => child.type === 'tag',
        ).length
        const directOperators = directTagCount > 1 ? [expression.operator] : []

        return [
            ...directOperators,
            ...expression.children.flatMap((child) =>
                this.getTagExpressionOperators(child),
            ),
        ]
    }

    isAndTagView(view: ViewListItem): boolean {
        return (
            this.getViewTagIds(view).length > 1 &&
            this.getTagExpressionOperators(view.scope.expression).includes(
                'AND',
            )
        )
    }

    getVisibleViews(snapshot = this.getRenderSnapshot()): ViewListItem[] {
        const query = snapshot.state.query.trim().toLowerCase()
        const views = getAvailableViews(snapshot)

        if (!query) {
            return views
        }

        return views.filter((view) => {
            const tagText = this.getViewTagEntities(view, snapshot)
                .map((tag) => tag.name)
                .join(' ')
            return [view.title, view.description, tagText]
                .join(' ')
                .toLowerCase()
                .includes(query)
        })
    }

    getVisibleTagHitCount(): number {
        return this.getVisibleNodes().filter((node) => node.type === 'tag')
            .length
    }

    getVisibleViewHitCount(): number {
        return this.getVisibleViews().length
    }

    /** Keeps the rows where they are while tags get selected and unselected. */
    private freezeListOrder(): void {
        if (this.state.frozenListOrder != null) {
            return
        }
        this.setState({
            frozenListOrder: {
                recentTagIds: this.state.recentTagIds,
                pinnedSelectedTagIds: [...this.selectedTagIds],
            },
        })
    }

    private rememberRecentTagIds(tagIds: string[]) {
        if (!this.isAddToContentContext()) {
            return
        }

        const selectedTagIds = [
            ...new Set(tagIds.filter((tagId) => tagId.trim().length > 0)),
        ]
        if (selectedTagIds.length === 0) {
            return
        }

        const selectedTagIdSet = new Set(selectedTagIds)
        const recentTagIds = [
            ...selectedTagIds.toReversed(),
            ...this.state.recentTagIds.filter(
                (tagId) => !selectedTagIdSet.has(tagId),
            ),
        ].slice(0, TAG_PICKER_RECENT_TAG_LIMIT)

        this.setState({ recentTagIds })
        void this.runQueuedTask(
            this.preferencesSaveQueue,
            'savePreferences',
            () =>
                this.deps.bgModules.tagPicker.setRecentTagIds({
                    tagIds: recentTagIds,
                }),
        ).catch((error) =>
            this.deps.services.logger.warn('Failed to persist recent tag IDs', {
                error,
            }),
        )
    }

    async selectTagIds(tagIds: string[]) {
        const uniqueTagIds = [...new Set(tagIds)]
        if (uniqueTagIds.length === 0) {
            return
        }

        if (
            !this.currentInputs.contentIds?.length &&
            (this.currentInputs.displayContext === 'editor' ||
                this.currentInputs.displayContext === 'editorFooter' ||
                this.currentInputs.displayContext === 'searchFilters')
        ) {
            for (const tagId of uniqueTagIds) {
                const tag = this.getTagEntityById(tagId)
                if (tag) {
                    this.currentInputs.onSelect?.(tag)
                }
            }
            return
        }

        const contentIds = this.currentInputs.contentIds ?? []
        this.freezeListOrder()
        let didChange = false
        for (const contentId of contentIds) {
            for (const tagId of uniqueTagIds) {
                const cacheResult =
                    this.deps.globalLogic.plugins.tags.applyTagToContentEntityCache(
                        {
                            contentId,
                            tagId,
                        },
                    )
                if (!cacheResult.allowed) {
                    return
                }
                didChange = cacheResult.didChange || didChange
            }
        }
        if (!didChange) {
            return
        }
        this.rememberRecentTagIds(uniqueTagIds)

        return this.persistenceQueue
            .run(async () => {
                for (const contentId of contentIds) {
                    for (const tagId of uniqueTagIds) {
                        try {
                            await this.deps.globalLogic.plugins.tags.persistTagForContentEntity(
                                {
                                    tagId,
                                    contentId,
                                },
                            )
                        } catch (error) {
                            this.deps.services.logger.warn(
                                'Tag assignment failed, reconciling...',
                                { error },
                            )
                            await this.reconcileContentEntityTags(contentIds)
                            throw error
                        }
                    }
                }
            })
            .catch((error) =>
                this.deps.services.logger.warn('Failed to assign tags', {
                    error,
                }),
            )
    }

    async selectView(view: ViewListItem) {
        if (this.currentInputs.onSelectViewId) {
            await this.currentInputs.onSelectViewId(view.id)
            return
        }

        await this.selectTagIds(this.getViewTagIds(view))
    }

    async selectViewById(viewId: string) {
        const view = this.getViewById(viewId)
        if (!view) {
            return
        }
        await this.selectView(view)
    }

    getViewById(
        viewId: string,
        snapshot = this.getRenderSnapshot(),
    ): ViewListItem | undefined {
        return getAvailableViews(snapshot).find(
            (candidate) => candidate.id === viewId,
        )
    }

    togglePlusMenu = (folderId: string) => {
        const openPlusMenuFolderIds = new Set(this.state.openPlusMenuFolderIds)
        if (openPlusMenuFolderIds.has(folderId)) {
            openPlusMenuFolderIds.delete(folderId)
        } else {
            openPlusMenuFolderIds.clear()
            openPlusMenuFolderIds.add(folderId)
        }
        this.setState({ openPlusMenuFolderIds })
    }

    closePlusMenus = (): void => {
        this.setState({ openPlusMenuFolderIds: new Set() })
    }

    /** Typing in the search field: the field shows the text at once, the list filters after that paint. */
    typeSearchText = (searchText: string): void => {
        this.setState({ searchText })
        if (!this.isTypedSearchScheduled) {
            this.isTypedSearchScheduled = true
            void this.applyTypedSearchAfterPaint()
        }
    }

    private async applyTypedSearchAfterPaint(): Promise<void> {
        const signal = this.signal
        await waitForNextPaint(signal)
        if (signal.aborted) {
            return
        }
        this.isTypedSearchScheduled = false
        this.applyTypedSearch()
    }

    private applyTypedSearch(): void {
        if (this.state.searchText !== this.state.query) {
            this.setQuery(this.state.searchText)
        }
    }

    private syncFocusedRowForQuery(query: string): void {
        const visible = this.getVisibleNodes()
        if (visible.length > 0) {
            const lowerQuery = query.trim().toLowerCase()
            let firstMatch = visible[0]
            if (lowerQuery.length > 0) {
                const match = visible.find(
                    (node) =>
                        node.type === 'tag' &&
                        node.name.toLowerCase().includes(lowerQuery),
                )
                if (match) firstMatch = match
            }
            this.setState({ focusedRowId: firstMatch.rowId })
        } else {
            this.setState({ focusedRowId: undefined })
        }
    }

    setQuery = (query: string) => {
        // Clearing the search puts the selected tags back on top.
        const previousTrimmedQuery = this.state.query.trim()
        const nextTrimmedQuery = query.trim()
        const isSearchReset =
            nextTrimmedQuery.length === 0 && previousTrimmedQuery.length > 0
        const queryChanged = nextTrimmedQuery !== previousTrimmedQuery
        this.setState({
            query,
            openPlusMenuFolderIds: new Set(),
            ...(isSearchReset ? { frozenListOrder: null } : {}),
            ...(!this.usesStaticTagSource() && queryChanged
                ? {
                      serverTagsHasMore: false,
                      serverTagsLoadState: 'running' as TaskState,
                      serverTagsLoadError: null,
                      isLoadingMoreServerTags: false,
                  }
                : {}),
        })
        if (!this.usesStaticTagSource() && queryChanged) {
            this.scheduleServerTagSearch(nextTrimmedQuery)
        }
        // Touch has no keyboard or hover focus. A focused first row would look selected, as `active` and `selected` share one style.
        if (this.isTouchMode()) {
            this.setState({ focusedRowId: undefined })
            return
        }
        this.syncFocusedRowForQuery(query)
    }

    setFocusedRowId = (rowId: string | undefined) => {
        this.setState({ focusedRowId: rowId })
    }

    setMobileEditMode = (isMobileEditMode: boolean) => {
        this.setState({
            isMobileEditMode,
            openPlusMenuFolderIds: new Set(),
            ...(isMobileEditMode
                ? {}
                : {
                      creatingInFolderId: undefined,
                      creatingType: undefined,
                      editingTagId: undefined,
                      editingRowId: undefined,
                      editingTagName: undefined,
                      newEntryName: undefined,
                  }),
        })
    }

    openRowMenu = (rowId: string, target: HTMLElement) => {
        this.setState({ rowMenuRowId: rowId, rowMenuTarget: target })
    }

    closeRowMenu = () => {
        this.setState({ rowMenuRowId: undefined, rowMenuTarget: undefined })
    }

    setDragPosition = (pos: { x: number; y: number } | undefined) => {
        this.setState({ dragPosition: pos })
    }

    getSelectedNode = (): TagPickerTreeNode | undefined => {
        if (!this.state.focusedRowId) return undefined
        const visible = this.getVisibleNodes()
        return visible.find((n) => n.rowId === this.state.focusedRowId)
    }

    isSpecialTag = (
        tagId: string,
        snapshot = this.getRenderSnapshot(),
    ): boolean => {
        if (this.isSpecialFolderId(tagId)) {
            return true
        }
        const tag = this.getTagEntityById(tagId, snapshot)
        return getSpecialTagTypeFromTag(tag) != null
    }

    private isSpecialFolderId(folderId: string): boolean {
        return isSpecialFolderId(folderId)
    }

    private getRootFolderId(snapshot = this.getRenderSnapshot()): string {
        return getRootFolderId(snapshot)
    }

    private getFavoriteTopPosition(itemId: string, folderId?: string): number {
        const rootFolderId = folderId ?? this.getRootFolderId()
        const rootFolder = this.getAvailableTagFolders()[rootFolderId]
        const branchItems =
            rootFolder?.members
                .filter((child) => child.id !== itemId)
                .map((child) => ({ id: child.id, key: child.position }))
                .sort((a, b) => a.key - b.key) ?? []

        if (branchItems.length === 0) {
            return DEFAULT_KEY
        }

        if (branchItems[0].key <= 0) {
            return branchItems[0].key - DEFAULT_SPACE_BETWEEN
        }

        return insertOrderedItemBeforeIndex(
            branchItems,
            itemId,
            0,
            DEFAULT_SPACE_BETWEEN,
        ).create.key
    }

    private expandFolder = (folderId: string) => {
        if (this.state.expandedFolders[folderId]) {
            return
        }

        this.setState({
            expandedFolders: {
                ...this.state.expandedFolders,
                [folderId]: true,
            },
        })
    }

    isFavoriteMember(id: string, type: FolderMemberType): boolean {
        const rootFolderId =
            this.state.favoriteAddFolderId ?? this.getRootFolderId()
        const rootFolder = this.getAvailableTagFolders()[rootFolderId]

        return (
            rootFolder?.members.some(
                (member) => member.id === id && member.type === type,
            ) ?? false
        )
    }

    addTagToFavoritesTop = async (tagId: string) => {
        const targetFolderId =
            this.state.favoriteAddFolderId ?? this.getRootFolderId()
        if (!targetFolderId) {
            return
        }

        this.expandFolder(targetFolderId)
        await this.runQueuedTask(this.folderMutationQueue, 'mutateFolder', () =>
            this.deps.globalLogic.plugins.tags.moveTagOrFolder({
                itemId: tagId,
                itemType: 'tag',
                newparent_id: targetFolderId,
                newPosition: this.getFavoriteTopPosition(tagId, targetFolderId),
                isMove: false,
            }),
        )
    }

    addViewToFavoritesTop = async (viewId: string) => {
        const targetFolderId =
            this.state.favoriteAddFolderId ?? this.getRootFolderId()
        const isRootTarget = this.state.favoriteAddFolderId == null
        if (!targetFolderId) {
            return
        }

        this.expandFolder(targetFolderId)
        await this.runQueuedTask(this.folderMutationQueue, 'mutateFolder', () =>
            this.deps.globalLogic.plugins.tags.addViewToFolder({
                folderId: targetFolderId,
                viewId,
                position: isRootTarget
                    ? this.getFavoriteTopPosition(viewId, targetFolderId)
                    : undefined,
            }),
        )
    }

    initiateRootFavoriteCreation = (
        type: 'folder',
        folderId = this.state.favoriteAddFolderId,
    ) => {
        const targetFolderId = folderId ?? this.getRootFolderId()
        const isRootTarget = folderId == null
        if (!targetFolderId) {
            return
        }

        this.setState({
            favoriteAddMode: undefined,
            favoriteAddMenuTarget: undefined,
            creatingInFolderId: targetFolderId,
            creatingType: type,
            creatingAtTop: isRootTarget,
            newEntryName: '',
            editingTagId: 'new-entry',
            editingRowId: `${targetFolderId}-new-entry`,
            query: '',
            expandedFolders: {
                ...this.state.expandedFolders,
                [targetFolderId]: true,
            },
            openPlusMenuFolderIds: new Set(),
            focusedRowId: `${targetFolderId}-new-entry`,
        })
    }

    setEditingTag = (node: TagPickerTreeNode) => {
        if (this.isSpecialTag(node.id)) {
            return
        }
        const tag = this.getTagEntityById(node.id)
        if (tag && this.currentInputs.onEditTag) {
            this.currentInputs.onEditTag(tag)
            return
        }
        this.setState({
            editingTagId: node.id,
            editingRowId: node.rowId,
            editingTagName: node.name,
        })
    }

    setEditingTagName = (name: string) => {
        if (this.state.editingTagId === 'new-entry') {
            this.setState({ newEntryName: name })
        } else {
            this.setState({ editingTagName: name })
        }
    }

    cancelRename = () => {
        this.setState({
            editingTagId: undefined,
            editingRowId: undefined,
            editingTagName: undefined,
        })
    }

    confirmRename = async () => {
        const { editingTagId, editingTagName, editingRowId } = this.state
        if (
            !editingTagId ||
            !editingTagName?.trim() ||
            this.isSpecialTag(editingTagId)
        ) {
            return
        }

        const visible = this.getVisibleNodes()
        const node = visible.find((n) => n.rowId === editingRowId)
        if (!node) return

        const type = node.type === 'folder' ? 'folder' : 'tag'

        this.cancelRename()

        return this.persistenceQueue
            .run(() =>
                this.deps.globalLogic.plugins.tags.renameTagOrFolder({
                    id: editingTagId,
                    name: editingTagName,
                    type,
                }),
            )
            .catch((error) => {
                this.deps.services.logger.error('Tag rename failed', { error })
            })
    }

    handleDragStart = (node: TagPickerTreeNode, isCopying?: boolean) => {
        if (this.isReorderingDisabled()) {
            return
        }

        window.addEventListener('keydown', this.handleDragKeyDown)
        window.addEventListener('keyup', this.handleDragKeyUp)
        this.setState({
            draggedItem: {
                id: node.id,
                name: node.name,
                parent_id: node.parent_id,
                type: node.type,
            },
            isCopying: !!isCopying,
        })
    }

    private calculateDropDepth(
        node: TagPickerTreeNode,
        dropPosition: 'before' | 'after' | 'inside',
        mouseX: number,
        rect: DOMRect,
    ): number {
        if (dropPosition === 'inside') {
            return node.depth + 1
        }

        // The row's content starts 12 px in (stock Button padding and border); each tree level indents 16 px (`w-4`).
        const paddingLeft = 12
        const indentStep = 16
        const targetDepth = Math.floor(
            (mouseX - paddingLeft + indentStep / 2) / indentStep,
        )

        const visible = this.getVisibleNodes()
        const nodeIndex = visible.findIndex((n) => n.rowId === node.rowId)

        if (dropPosition === 'after') {
            if (node.type === 'folder' && node.isExpanded) {
                return node.depth + 1
            } else {
                const nextNode = visible[nodeIndex + 1]
                const minDepth = nextNode ? nextNode.depth : 0
                return Math.max(minDepth, Math.min(node.depth, targetDepth))
            }
        } else {
            const prevNode = visible[nodeIndex - 1]
            if (prevNode) {
                const minDepth = node.depth
                let maxDepth = prevNode.depth
                if (prevNode.type === 'folder' && prevNode.isExpanded) {
                    maxDepth = prevNode.depth + 1
                }
                return Math.max(minDepth, Math.min(maxDepth, targetDepth))
            } else {
                return node.depth
            }
        }
    }

    handleDragOver = (rowId: string, event: React.DragEvent) => {
        if (this.isReorderingDisabled()) {
            return
        }

        event.preventDefault()
        const isFolderMemberDrag = this.hasDraggedFolderMember(event)
        const isCopying =
            this.state.draggedItem?.type === 'tag' && event.shiftKey

        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = isFolderMemberDrag
                ? 'copy'
                : isCopying
                  ? 'link'
                  : 'move'
        }

        const visible = this.getVisibleNodes()
        const node = visible.find((n) => n.rowId === rowId)
        if (!node) return

        if (isFolderMemberDrag) {
            const rootFolderId = this.getRootFolderId()
            if (node.type !== 'folder' && node.parent_id !== rootFolderId) {
                this.handleDragLeave()
                return
            }
            const rect = (
                event.currentTarget as HTMLElement
            ).getBoundingClientRect()
            const y = event.clientY - rect.top
            const dropPosition =
                node.type === 'folder'
                    ? 'inside'
                    : y < rect.height * 0.5
                      ? 'before'
                      : 'after'
            const dropDepth = node.type === 'folder' ? node.depth + 1 : 0
            if (
                this.state.dropTargetRowId !== rowId ||
                this.state.dropPosition !== dropPosition ||
                this.state.dropDepth !== dropDepth ||
                this.state.dragPosition?.x !== event.clientX ||
                this.state.dragPosition?.y !== event.clientY
            ) {
                this.setState({
                    dropTargetRowId: rowId,
                    dropPosition,
                    dropDepth,
                    isCopying: false,
                    dragPosition: { x: event.clientX, y: event.clientY },
                })
            }
            return
        }

        if (!this.state.draggedItem) {
            return
        }

        if (this.state.draggedItem?.id === node.id) {
            if (
                this.state.dropTargetRowId ||
                this.state.dropPosition ||
                this.state.isCopying !== isCopying ||
                this.state.dragPosition?.x !== event.clientX ||
                this.state.dragPosition?.y !== event.clientY
            ) {
                this.setState({
                    dropTargetRowId: undefined,
                    dropPosition: undefined,
                    isCopying,
                    dragPosition: { x: event.clientX, y: event.clientY },
                })
            }
            return
        }

        const rect = (
            event.currentTarget as HTMLElement
        ).getBoundingClientRect()
        const y = event.clientY - rect.top
        const height = rect.height

        let dropPosition: 'before' | 'after' | 'inside'

        if (node.type === 'folder') {
            if (y < height * 0.25) {
                dropPosition = 'before'
            } else if (y > height * 0.75) {
                dropPosition = 'after'
            } else {
                dropPosition = 'inside'
            }
        } else {
            if (y < height * 0.5) {
                dropPosition = 'before'
            } else {
                dropPosition = 'after'
            }
        }

        const mouseX = event.clientX - rect.left
        const dropDepth = this.calculateDropDepth(
            node,
            dropPosition,
            mouseX,
            rect,
        )

        if (
            this.state.dropTargetRowId !== rowId ||
            this.state.dropPosition !== dropPosition ||
            this.state.dropDepth !== dropDepth ||
            this.state.isCopying !== isCopying ||
            this.state.dragPosition?.x !== event.clientX ||
            this.state.dragPosition?.y !== event.clientY
        ) {
            this.setState({
                dropTargetRowId: rowId,
                dropPosition,
                dropDepth,
                isCopying,
                dragPosition: { x: event.clientX, y: event.clientY },
            })

            if (this.dragOpenTimeout) {
                clearTimeout(this.dragOpenTimeout)
                this.dragOpenTimeout = undefined
            }

            if (
                dropPosition === 'inside' &&
                node.type === 'folder' &&
                !node.isExpanded
            ) {
                this.dragOpenTimeout = setTimeout(() => {
                    this.toggleFolderExpansion(node.id)
                    this.dragOpenTimeout = undefined
                }, 1000)
            }
        }
    }

    handleSearchResultTagOrViewDragOver = (
        rowId: string,
        event: React.DragEvent,
    ) => {
        const node = this.getVisibleNodes().find((n) => n.rowId === rowId)
        if (!node || !this.canDropSearchResultOnTagOrView(node, event)) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy'
        }

        if (
            this.state.dropTargetRowId !== rowId ||
            this.state.dropPosition !== 'inside' ||
            this.state.dropDepth !== node.depth ||
            this.state.dragPosition?.x !== event.clientX ||
            this.state.dragPosition?.y !== event.clientY
        ) {
            this.setState({
                dropTargetRowId: rowId,
                dropPosition: 'inside',
                dropDepth: node.depth,
                isCopying: false,
                dragPosition: { x: event.clientX, y: event.clientY },
            })
        }
    }

    handleSearchResultTagDragOver = (
        params: { rowId: string; tagId: string; depth: number },
        event: React.DragEvent,
    ) => {
        if (!this.canDropSearchResultOnTagId(params.tagId, event)) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy'
        }

        if (
            this.state.dropTargetRowId !== params.rowId ||
            this.state.dropPosition !== 'inside' ||
            this.state.dropDepth !== params.depth ||
            this.state.dragPosition?.x !== event.clientX ||
            this.state.dragPosition?.y !== event.clientY
        ) {
            this.setState({
                dropTargetRowId: params.rowId,
                dropPosition: 'inside',
                dropDepth: params.depth,
                isCopying: false,
                dragPosition: { x: event.clientX, y: event.clientY },
            })
        }
    }

    handleSearchResultTagOrViewDragLeave = () => {
        this.setState({
            dropTargetRowId: undefined,
            dropPosition: undefined,
            dropDepth: undefined,
            dragPosition: undefined,
        })
    }

    handleDragLeave = () => {
        if (this.isReorderingDisabled()) {
            return
        }

        if (this.dragOpenTimeout) {
            clearTimeout(this.dragOpenTimeout)
            this.dragOpenTimeout = undefined
        }
        this.setState({
            dropTargetRowId: undefined,
            dropPosition: undefined,
            dropDepth: undefined,
            dragPosition: undefined,
        })
    }

    handleListDragOver = (event: React.DragEvent) => {
        if (this.isReorderingDisabled()) {
            return
        }

        event.preventDefault()
        const isFolderMemberDrag = this.hasDraggedFolderMember(event)
        if (isFolderMemberDrag) {
            if (event.dataTransfer) {
                event.dataTransfer.dropEffect = 'copy'
            }
            if (
                this.state.dropTargetRowId ||
                this.state.dropPosition ||
                this.state.dropDepth ||
                this.state.dragPosition?.x !== event.clientX ||
                this.state.dragPosition?.y !== event.clientY
            ) {
                this.setState({
                    dropTargetRowId: undefined,
                    dropPosition: undefined,
                    dropDepth: undefined,
                    isCopying: false,
                    dragPosition: { x: event.clientX, y: event.clientY },
                })
            }
            return
        }

        const items = this.getVisibleNodes()
        if (items.length === 0) return

        const isCopying =
            this.state.draggedItem?.type === 'tag' && event.shiftKey

        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = isCopying ? 'link' : 'move'
        }

        const rect = (
            event.currentTarget as HTMLElement
        ).getBoundingClientRect()
        const y = event.clientY - rect.top

        let targetRowId: string
        let dropPosition: 'before' | 'after'

        if (y < rect.height / 2) {
            targetRowId = items[0].rowId
            dropPosition = 'before'
        } else {
            targetRowId = items[items.length - 1].rowId
            dropPosition = 'after'
        }

        const node = items.find((n) => n.rowId === targetRowId)
        if (!node) return
        if (this.isSpecialTag(node.id)) return

        const mouseX = event.clientX - rect.left
        const dropDepth = this.calculateDropDepth(
            node,
            dropPosition,
            mouseX,
            rect,
        )

        if (
            this.state.dropTargetRowId !== targetRowId ||
            this.state.dropPosition !== dropPosition ||
            this.state.dropDepth !== dropDepth ||
            this.state.isCopying !== isCopying ||
            this.state.dragPosition?.x !== event.clientX ||
            this.state.dragPosition?.y !== event.clientY
        ) {
            this.setState({
                dropTargetRowId: targetRowId,
                dropPosition,
                dropDepth,
                isCopying,
                dragPosition: { x: event.clientX, y: event.clientY },
            })
        }
    }

    handleListDrop = async (event: React.DragEvent) => {
        if (this.isReorderingDisabled()) {
            return
        }

        event.preventDefault()
        const draggedFolderMemberPayload =
            this.getDraggedFolderMemberPayload(event)
        if (draggedFolderMemberPayload) {
            const targetNode = this.state.dropTargetRowId
                ? this.getVisibleNodes().find(
                      (node) => node.rowId === this.state.dropTargetRowId,
                  )
                : undefined
            const targetFolderId =
                targetNode?.type === 'folder'
                    ? targetNode.id
                    : (targetNode?.parent_id ?? this.getRootFolderId())
            await this.addDraggedFolderMemberToFolder(
                draggedFolderMemberPayload,
                targetFolderId,
            )
            this.handleDragEnd()
            return
        }

        const { dropTargetRowId } = this.state
        if (dropTargetRowId) {
            const targetNode = this.getVisibleNodes().find(
                (node) => node.rowId === dropTargetRowId,
            )
            if (targetNode && this.isSpecialTag(targetNode.id)) {
                return
            }
            this.handleDrop(dropTargetRowId, event)
        }
    }

    handleSearchResultTagOrViewDrop = async (
        rowId: string,
        event: React.DragEvent,
    ) => {
        const visible = this.getVisibleNodes()
        const node = visible.find((n) => n.rowId === rowId)
        if (!node || !this.canDropSearchResultOnTagOrView(node, event)) {
            return
        }

        const contentId = this.getDraggedSearchResultContentId(event)
        if (!contentId) {
            this.handleDragEnd()
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.handleDragEnd()

        if (node.type === 'view') {
            const view = this.getViewById(node.id)
            const tagIds = view ? this.getViewTagIds(view) : []
            if (tagIds.length === 0) {
                return
            }

            if (this.currentInputs.onDropSearchResultOnTags) {
                await this.currentInputs.onDropSearchResultOnTags({
                    contentId,
                    tagIds,
                    viewId: node.id,
                })
                return
            }

            await Promise.all(
                tagIds.map((tagId) =>
                    this.assignTagToContentEntities(
                        tagId,
                        this.getTagEntityById(tagId)?.name,
                        [contentId],
                    ),
                ),
            )
            return
        }

        const tag = this.getTagEntityById(node.id)
        if (!tag) {
            return
        }

        await this.dropSearchResultOnTag(contentId, tag.id)
    }

    handleSearchResultTagDrop = async (
        params: { rowId: string; tagId: string },
        event: React.DragEvent,
    ) => {
        if (!this.canDropSearchResultOnTagId(params.tagId, event)) {
            return
        }

        const contentId = this.getDraggedSearchResultContentId(event)
        if (!contentId) {
            this.handleDragEnd()
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.handleDragEnd()

        await this.dropSearchResultOnTag(contentId, params.tagId)
    }

    private dropSearchResultOnTag = async (
        contentId: string,
        tagId: string,
    ) => {
        const tag = this.getTagEntityById(tagId)
        if (!tag) {
            return
        }

        if (this.currentInputs.onDropSearchResultOnTag) {
            await this.currentInputs.onDropSearchResultOnTag({
                contentId,
                tagId: tag.id,
                tagName: tag.name,
            })
            return
        }

        await this.assignTagToContentEntities(tag.id, tag.name, [contentId])
    }

    handleHeaderDragOver = (event: React.DragEvent) => {
        if (this.isReorderingDisabled()) {
            return
        }

        event.preventDefault()
        const isFolderMemberDrag = this.hasDraggedFolderMember(event)
        if (isFolderMemberDrag) {
            if (event.dataTransfer) {
                event.dataTransfer.dropEffect = 'copy'
            }
            if (
                this.state.dropTargetRowId ||
                this.state.dropPosition ||
                this.state.dropDepth ||
                this.state.dragPosition?.x !== event.clientX ||
                this.state.dragPosition?.y !== event.clientY
            ) {
                this.setState({
                    dropTargetRowId: undefined,
                    dropPosition: undefined,
                    dropDepth: undefined,
                    isCopying: false,
                    dragPosition: { x: event.clientX, y: event.clientY },
                })
            }
            return
        }

        const items = this.getVisibleNodes()
        if (items.length === 0) return

        const isCopying =
            this.state.draggedItem?.type === 'tag' && event.shiftKey

        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = isCopying ? 'link' : 'move'
        }

        const targetRowId = items[0].rowId
        const dropPosition = 'before'
        const node = items[0]
        const dropDepth = node.depth

        if (
            this.state.dropTargetRowId !== targetRowId ||
            this.state.dropPosition !== dropPosition ||
            this.state.dropDepth !== dropDepth ||
            this.state.isCopying !== isCopying ||
            this.state.dragPosition?.x !== event.clientX ||
            this.state.dragPosition?.y !== event.clientY
        ) {
            this.setState({
                dropTargetRowId: targetRowId,
                dropPosition,
                dropDepth,
                isCopying,
                dragPosition: { x: event.clientX, y: event.clientY },
            })
        }
    }

    handleDragEnd = () => {
        window.removeEventListener('keydown', this.handleDragKeyDown)
        window.removeEventListener('keyup', this.handleDragKeyUp)
        if (this.dragOpenTimeout) {
            clearTimeout(this.dragOpenTimeout)
            this.dragOpenTimeout = undefined
        }
        this.setState({
            draggedItem: undefined,
            dropTargetRowId: undefined,
            dropPosition: undefined,
            dropDepth: undefined,
            isCopying: false,
            dragPosition: undefined,
        })
    }

    handleDrop = async (targetRowId: string, event?: React.DragEvent) => {
        if (this.isReorderingDisabled()) {
            this.handleDragEnd()
            return
        }

        const { draggedItem, dropPosition, dropDepth, isCopying } = this.state
        const draggedFolderMemberPayload = event
            ? this.getDraggedFolderMemberPayload(event)
            : undefined
        if (!dropPosition) return

        if (this.dragOpenTimeout) {
            clearTimeout(this.dragOpenTimeout)
            this.dragOpenTimeout = undefined
        }

        if (draggedFolderMemberPayload) {
            const visible = this.getVisibleNodes()
            const targetNode = visible.find((n) => n.rowId === targetRowId)
            if (targetNode) {
                const targetFolderId =
                    targetNode.type === 'folder'
                        ? targetNode.id
                        : targetNode.parent_id
                await this.addDraggedFolderMemberToFolder(
                    draggedFolderMemberPayload,
                    targetFolderId,
                )
            }
            this.handleDragEnd()
            return
        }

        if (!draggedItem) return
        if (
            draggedItem.type === 'create-tag' ||
            draggedItem.type === 'create-folder'
        ) {
            return
        }
        const draggedItemType: FolderMemberType = draggedItem.type

        const p = this.treeMutationQueue.run(async () => {
            const visible = this.getVisibleNodes()
            const targetNode = visible.find((n) => n.rowId === targetRowId)
            if (!targetNode) return

            if (this.isAncestor(draggedItem.id, targetRowId)) {
                this.handleDragEnd()
                return
            }

            let newparent_id: string | undefined
            let newPosition: number
            let relativeToNodeId = targetNode.id

            if (dropPosition === 'inside') {
                newparent_id = targetNode.id
            } else {
                if (dropDepth !== undefined && dropDepth > targetNode.depth) {
                    if (dropPosition === 'after') {
                        newparent_id = targetNode.id
                    } else {
                        const nodeIndex = visible.findIndex(
                            (n) => n.rowId === targetRowId,
                        )
                        let foundparent_id: string | undefined
                        for (let i = nodeIndex - 1; i >= 0; i--) {
                            const n = visible[i]
                            if (
                                n.depth === dropDepth - 1 &&
                                n.type === 'folder'
                            ) {
                                foundparent_id = n.id
                                break
                            }
                        }
                        newparent_id = foundparent_id ?? targetNode.parent_id
                    }
                } else if (
                    dropDepth !== undefined &&
                    dropDepth < targetNode.depth
                ) {
                    let current = targetNode
                    while (current.depth > dropDepth) {
                        const parentNode = visible.find(
                            (n) => n.id === current.parent_id,
                        )
                        if (!parentNode) break
                        current = parentNode
                    }
                    newparent_id = current.parent_id
                    relativeToNodeId = current.id
                } else {
                    newparent_id = targetNode.parent_id
                }
            }

            const branchItems: OrderedItem[] = []
            const rootFolderId = this.getRootFolderId()
            const tagFolders = this.getAvailableTagFolders()
            const parentFolder = tagFolders?.[newparent_id ?? rootFolderId]
            if (parentFolder) {
                parentFolder.members.forEach((child) => {
                    if (child.id !== draggedItem.id) {
                        branchItems.push({ id: child.id, key: child.position })
                    }
                })
            }
            branchItems.sort((a, b) => a.key - b.key)

            if (
                dropPosition === 'inside' ||
                (dropPosition === 'after' && dropDepth! > targetNode.depth)
            ) {
                newPosition = pushOrderedItem(
                    branchItems,
                    draggedItem.id,
                    undefined,
                    DEFAULT_SPACE_BETWEEN,
                ).create.key
            } else {
                let targetIndex = branchItems.findIndex(
                    (item) => item.id === relativeToNodeId,
                )
                if (dropPosition === 'after') {
                    targetIndex += 1
                }

                if (targetIndex >= branchItems.length) {
                    newPosition = pushOrderedItem(
                        branchItems,
                        draggedItem.id,
                        undefined,
                        DEFAULT_SPACE_BETWEEN,
                    ).create.key
                } else {
                    newPosition = insertOrderedItemBeforeIndex(
                        branchItems,
                        draggedItem.id,
                        targetIndex,
                    ).create.key
                }
            }

            await this.deps.globalLogic.plugins.tags.moveTagOrFolder({
                itemId: draggedItem.id,
                newparent_id,
                newPosition,
                oldparent_id: draggedItem.parent_id,
                itemType: draggedItemType,
                isMove: draggedItemType === 'tag' ? isCopying === false : true,
            })

            if (
                isCopying &&
                newparent_id &&
                !this.state.expandedFolders[newparent_id]
            ) {
                this.toggleFolderExpansion(newparent_id)
            }
        })

        this.handleDragEnd()
        await p
    }

    private isAncestor(draggedId: string, targetRowId: string): boolean {
        const visible = this.getVisibleNodes()
        const targetNode = visible.find((n) => n.rowId === targetRowId)
        if (!targetNode) return false
        if (draggedId === targetNode.id) return true
        if (!targetNode.parent_id) return false

        const targetIndex = visible.findIndex((n) => n.rowId === targetRowId)
        for (let i = targetIndex - 1; i >= 0; i--) {
            const node = visible[i]
            if (
                node.id === targetNode.parent_id &&
                node.depth < targetNode.depth
            ) {
                return this.isAncestor(draggedId, node.rowId)
            }
        }

        return false
    }

    async createTagByName(
        name: string,
        type: 'tag' | 'folder' = 'tag',
        options: {
            insertAtTop?: boolean
            selectCreatedTag?: boolean
            parentFolderId?: string
            addToFavoritesList?: boolean
        } = {},
    ) {
        const trimmed = name.trim()
        if (!trimmed) return

        const signal = this.signal
        const tagId = generateUUID()
        const contentIds = this.currentInputs.contentIds
            ? [...this.currentInputs.contentIds]
            : []

        return this.persistenceQueue
            .run(async () => {
                const rootFolderId =
                    options.parentFolderId ?? this.getRootFolderId()
                const shouldAddToFavoritesList =
                    type === 'folder' || options.addToFavoritesList === true
                if (shouldAddToFavoritesList) {
                    this.expandFolder(rootFolderId)
                }
                const branchItems: OrderedItem[] = []
                const previousTagFolders = this.getAvailableTagFolders()
                const rootFolder = previousTagFolders?.[rootFolderId]
                if (shouldAddToFavoritesList && rootFolder) {
                    rootFolder.members.forEach((child) => {
                        branchItems.push({ id: child.id, key: child.position })
                    })
                }
                branchItems.sort((a, b) => a.key - b.key)
                const position = options.insertAtTop
                    ? branchItems.length > 0
                        ? insertOrderedItemBeforeIndex(
                              branchItems,
                              tagId,
                              0,
                              DEFAULT_SPACE_BETWEEN,
                          ).create.key
                        : DEFAULT_KEY
                    : pushOrderedItem(
                          branchItems,
                          tagId,
                          undefined,
                          DEFAULT_SPACE_BETWEEN,
                      ).create.key

                const createTagPromise =
                    this.deps.globalLogic.plugins.tags.createTagOrFolder({
                        id: tagId,
                        name: trimmed,
                        type,
                        parent_id: rootFolderId,
                        position,
                        addToFolder: shouldAddToFavoritesList,
                    })

                const assignToContentPromise =
                    type === 'tag'
                        ? this.assignTagToContentEntities(
                              tagId,
                              trimmed,
                              contentIds,
                          )
                        : Promise.resolve()

                const shouldSelectCreatedTag =
                    options.selectCreatedTag ??
                    this.currentInputs.selectCreatedTags
                if (
                    type === 'tag' &&
                    contentIds.length === 0 &&
                    shouldSelectCreatedTag !== false
                ) {
                    this.currentInputs.onSelect?.({
                        id: tagId,
                        name: trimmed,
                        created_at: Date.now(),
                        updated_at: Date.now(),
                    })
                }

                if (
                    type === 'tag' &&
                    this.state.serverTagIds != null &&
                    !this.state.serverTagIds.includes(tagId)
                ) {
                    this.setState({
                        serverTagIds: [tagId, ...this.state.serverTagIds],
                    })
                }

                if (type === 'tag' && contentIds.length > 0) {
                    this.rememberRecentTagIds([tagId])
                }

                const [createdTagId] = await Promise.all([
                    createTagPromise,
                    assignToContentPromise,
                ])
                if (!createdTagId) {
                    throw new Error('Tag or folder creation did not complete')
                }
                if (signal.aborted) {
                    return
                }
                this.setQuery('')

                if (type === 'tag' && options.addToFavoritesList === true) {
                    this.currentInputs.onFavoriteAddComplete?.()
                }
            })
            .catch((error) => {
                // This also logs errors from the queue callback itself.
                this.deps.services.logger.error('Tag creation failed', {
                    error,
                })
            })
    }

    initiateChildCreation = (folderId: string, type: 'tag' | 'folder') => {
        this.setState({
            creatingInFolderId: folderId,
            creatingType: type,
            creatingAtTop: false,
            newEntryName: '',
            editingTagId: 'new-entry',
            editingRowId: `${folderId}-new-entry`,
            query: '',
            expandedFolders: {
                ...this.state.expandedFolders,
                [folderId]: true,
            },
            openPlusMenuFolderIds: new Set(),
            focusedRowId: `${folderId}-new-entry`,
        })
    }

    setNewEntryName = (name: string) => {
        this.setState({ newEntryName: name })
    }

    cancelNewEntry = (options?: {
        resetQuery?: boolean
        itemToFocusId?: string
    }) => {
        this.setState({
            creatingInFolderId: undefined,
            creatingType: undefined,
            creatingAtTop: undefined,
            newEntryName: undefined,
            editingTagId: undefined,
            editingRowId: undefined,
        })
        if (options?.resetQuery) {
            this.setQuery('')
        }
        if (options?.itemToFocusId) {
            const visible = this.getVisibleNodes()
            const node = visible.find((n) => n.id === options.itemToFocusId)
            if (node) this.setState({ focusedRowId: node.rowId })
        }
    }

    confirmNewEntry = async () => {
        const {
            creatingInFolderId,
            creatingType,
            creatingAtTop,
            newEntryName,
        } = this.state
        if (!creatingInFolderId || !creatingType || !newEntryName?.trim()) {
            this.cancelNewEntry()
            return
        }

        const trimmed = newEntryName.trim()
        const tagId = generateUUID()
        const contentIds = this.currentInputs.contentIds
            ? [...this.currentInputs.contentIds]
            : []

        this.cancelNewEntry({ itemToFocusId: tagId })

        return this.persistenceQueue
            .run(async () => {
                const branchItems: OrderedItem[] = []
                const previousTagFolders = this.getAvailableTagFolders()
                const parentFolder = previousTagFolders[creatingInFolderId]
                if (parentFolder) {
                    parentFolder.members.forEach((child) => {
                        branchItems.push({ id: child.id, key: child.position })
                    })
                }
                branchItems.sort((a, b) => a.key - b.key)
                const position = creatingAtTop
                    ? branchItems.length > 0
                        ? insertOrderedItemBeforeIndex(
                              branchItems,
                              tagId,
                              0,
                              DEFAULT_SPACE_BETWEEN,
                          ).create.key
                        : DEFAULT_KEY
                    : pushOrderedItem(
                          branchItems,
                          tagId,
                          undefined,
                          DEFAULT_SPACE_BETWEEN,
                      ).create.key

                const createTagPromise =
                    this.deps.globalLogic.plugins.tags.createTagOrFolder({
                        id: tagId,
                        name: trimmed,
                        type: creatingType,
                        parent_id: creatingInFolderId,
                        position,
                    })

                const assignToContentPromise =
                    creatingType === 'tag'
                        ? this.assignTagToContentEntities(
                              tagId,
                              trimmed,
                              contentIds,
                          )
                        : Promise.resolve()

                if (
                    creatingType === 'tag' &&
                    this.state.serverTagIds != null &&
                    !this.state.serverTagIds.includes(tagId)
                ) {
                    this.setState({
                        serverTagIds: [tagId, ...this.state.serverTagIds],
                    })
                }

                if (creatingType === 'tag' && contentIds.length > 0) {
                    this.rememberRecentTagIds([tagId])
                }

                await Promise.all([createTagPromise, assignToContentPromise])
            })
            .catch((error) => {
                this.deps.services.logger.error(
                    'Tag creation in folder failed',
                    { error },
                )
            })
    }

    private async deleteItem(id: string, type: 'tag' | 'folder') {
        const requestId = this.latestServerTagSearchRequestId
        const tagIds = this.state.serverTagIds
        const tagIndex = type === 'tag' ? (tagIds?.indexOf(id) ?? -1) : -1
        if (tagIds != null && tagIndex >= 0) {
            this.setState({
                serverTagIds: tagIds.filter((tagId) => tagId !== id),
            })
        }

        try {
            await this.persistenceQueue.run(() =>
                this.deps.globalLogic.plugins.tags.deleteTagOrFolder({
                    id,
                    type,
                }),
            )
        } catch (error) {
            const currentTagIds = this.state.serverTagIds
            if (
                !this.signal.aborted &&
                requestId === this.latestServerTagSearchRequestId &&
                tagIndex >= 0 &&
                currentTagIds != null &&
                !currentTagIds.includes(id)
            ) {
                this.setState({
                    serverTagIds: [
                        ...currentTagIds.slice(0, tagIndex),
                        id,
                        ...currentTagIds.slice(tagIndex),
                    ],
                })
            }
            throw error
        }
    }

    requestDeleteItem = (item: {
        id: string
        name: string
        type: 'tag' | 'folder'
    }) => {
        if (this.isSpecialTag(item.id)) {
            return
        }
        this.cancelRename()
        this.setState({
            pendingDeleteItem: item,
            deletePendingItemState: 'pristine',
            deletePendingItemError: null,
        })
    }

    cancelPendingDeleteItem = () => {
        if (this.state.deletePendingItemState === 'running') {
            return
        }
        this.setState({
            pendingDeleteItem: undefined,
            deletePendingItemState: 'pristine',
            deletePendingItemError: null,
        })
    }

    requestRemoveMember = (item: {
        id: string
        name: string
        type: 'tag' | 'folder'
        folderId: string
    }) => {
        this.cancelRename()
        this.setState({
            pendingDeleteItem: item,
            deletePendingItemState: 'pristine',
            deletePendingItemError: null,
        })
    }

    confirmPendingDeleteItem = async () => {
        const item = this.state.pendingDeleteItem
        if (!item || this.state.deletePendingItemState === 'running') {
            return
        }

        await this.executeTask('deletePendingItem', async () => {
            const { folderId } = item
            if (folderId != null) {
                await this.removeMemberFromFolder({
                    memberId: item.id,
                    folderId,
                })
            } else {
                await this.deleteItem(item.id, item.type)
            }
            if (this.signal.aborted) return
            this.setState({ pendingDeleteItem: undefined })
        })
        if (!this.signal.aborted && this.state.pendingDeleteItem == null) {
            this.focusSearch()
        }
    }

    private removeMemberFromFolder(params: {
        memberId: string
        folderId: string
    }) {
        return this.persistenceQueue.run(() =>
            this.deps.globalLogic.plugins.tags.removeFolderMember(params),
        )
    }

    handleKeyboardEvent = (
        event: React.KeyboardEvent<HTMLInputElement>,
    ): boolean => {
        const { key } = event
        event.stopPropagation?.()

        // These keys act on the list, so it must match the typed text first. Other keys must not wait for the filter.
        if (key === 'Enter' || isListKeyboardKey(key)) {
            this.applyTypedSearch()
        }

        if (this.state.creatingInFolderId) {
            if (key === 'Escape') {
                event.preventDefault?.()
                event.stopPropagation?.()
                this.cancelNewEntry()
                return true
            }
            if (key === 'Enter') {
                event.preventDefault?.()
                event.stopPropagation?.()
                this.confirmNewEntry()
                return true
            }
            return false
        }

        if (this.state.editingTagId) {
            if (key === 'Escape') {
                event.preventDefault?.()
                event.stopPropagation?.()
                this.cancelRename()
                return true
            }
            if (key === 'Enter') {
                event.preventDefault?.()
                event.stopPropagation?.()
                this.confirmRename()
                return true
            }
            return false
        }

        if (key === 'Escape' || key === 'Enter') {
            event.preventDefault?.()
            event.stopPropagation?.()
        }

        if (key === 'Escape') {
            this.closePopout()
            return true
        }

        if (isListKeyboardKey(key)) {
            const visible = this.getVisibleNodes()
            const rowIdByNodeId = new Map(
                visible.map((node) => [node.id, node.rowId]),
            )
            const move = getListKeyboardMove(
                key,
                visible.map((node) => ({
                    rowId: node.rowId,
                    parentRowId:
                        node.parent_id != null
                            ? rowIdByNodeId.get(node.parent_id)
                            : undefined,
                    expanded:
                        node.type === 'folder' ? node.isExpanded : undefined,
                })),
                this.state.focusedRowId,
            )
            if (move == null) {
                return false
            }
            event.preventDefault?.()
            event.stopPropagation?.()
            if (move.type === 'highlight') {
                this.setFocusedRowId(move.rowId)
                scrollHighlightedRowIntoView(this.tagListElement, move.rowId)
            } else {
                const node = visible.find((n) => n.rowId === move.rowId)
                if (node != null) {
                    this.toggleFolderExpansion(node.id)
                }
            }
            this.navigate(key)
            return true
        }

        if (key === 'Enter') {
            if (this.currentInputs.readOnly) {
                const selectedNode = this.getSelectedNode()
                if (selectedNode) {
                    this.selectTag(selectedNode)
                }
                return true
            }
            if (event.metaKey || event.ctrlKey) {
                this.createTagByName(this.state.query, 'folder')
                return true
            }

            const selectedNode = this.getSelectedNode()
            if (selectedNode) {
                this.selectTag(selectedNode)
            } else if (this.state.query.trim().length > 0) {
                this.createTagByName(this.state.query, 'tag', {
                    insertAtTop:
                        this.state.favoriteAddMode === 'tag' &&
                        this.state.favoriteAddFolderId == null,
                    parentFolderId: this.state.favoriteAddFolderId,
                    selectCreatedTag: this.state.favoriteAddMode !== 'tag',
                    addToFavoritesList: this.state.favoriteAddMode === 'tag',
                })
            }
            return true
        }

        return false
    }

    async selectTag(tagNode: TagPickerTreeNode) {
        if (this.state.favoriteAddMode === 'tag') {
            if (tagNode.type === 'create-tag') {
                return this.createTagByName(tagNode.name, 'tag', {
                    insertAtTop: this.state.favoriteAddFolderId == null,
                    parentFolderId: this.state.favoriteAddFolderId,
                    selectCreatedTag: false,
                    addToFavoritesList: true,
                })
            }
            if (tagNode.type === 'tag') {
                const signal = this.signal
                await this.addTagToFavoritesTop(tagNode.id)
                if (signal.aborted) {
                    return
                }
                this.setQuery('')
                this.currentInputs.onFavoriteAddComplete?.()
                return
            }
        }

        if (tagNode.type === 'create-tag') {
            return this.createTagByName(tagNode.name, 'tag')
        }
        if (tagNode.type === 'create-folder') {
            return this.createTagByName(tagNode.name, 'folder')
        }
        if (tagNode.type === 'folder') {
            this.toggleFolderExpansion(tagNode.id)
            return
        }
        if (tagNode.type === 'view') {
            return this.selectViewById(tagNode.id)
        }

        if (
            !this.currentInputs.contentIds?.length &&
            (this.currentInputs.displayContext === 'editor' ||
                this.currentInputs.displayContext === 'editorFooter' ||
                this.currentInputs.displayContext === 'searchFilters')
        ) {
            const tag = this.getTagEntityById(tagNode.id)
            if (tag) this.currentInputs.onSelect?.(tag)
            return
        }

        if (this.selectedTagIds.has(tagNode.id)) {
            return this.unSelectTag(tagNode)
        }

        const contentIds = this.currentInputs.contentIds ?? []
        this.freezeListOrder()
        let didChange = false
        for (const contentId of contentIds) {
            const cacheResult =
                this.deps.globalLogic.plugins.tags.applyTagToContentEntityCache(
                    {
                        contentId,
                        tagId: tagNode.id,
                    },
                )
            if (!cacheResult.allowed) {
                return
            }
            didChange = cacheResult.didChange || didChange
        }
        if (!didChange) {
            return
        }
        this.rememberRecentTagIds([tagNode.id])

        return this.persistenceQueue
            .run(async () => {
                for (const contentId of contentIds) {
                    try {
                        await this.deps.globalLogic.plugins.tags.persistTagForContentEntity(
                            {
                                tagId: tagNode.id,
                                contentId,
                            },
                        )
                    } catch (error) {
                        this.deps.services.logger.warn(
                            'Tag assignment failed, reconciling...',
                            { error },
                        )
                        await this.reconcileContentEntityTags(contentIds)
                        throw error
                    }
                }
            })
            .catch((error) =>
                this.deps.services.logger.warn('Failed to assign tag', {
                    error,
                }),
            )
    }

    async unSelectTag(tagNode: TagPickerTreeNode) {
        if (tagNode.type === 'folder') return

        if (
            !this.currentInputs.contentIds?.length &&
            (this.currentInputs.displayContext === 'editor' ||
                this.currentInputs.displayContext === 'editorFooter' ||
                this.currentInputs.displayContext === 'searchFilters')
        ) {
            const tag = this.getTagEntityById(tagNode.id)
            if (tag) this.currentInputs.onSelect?.(tag)
            return
        }

        const contentIds = this.currentInputs.contentIds ?? []
        this.freezeListOrder()
        let didChange = false
        for (const contentId of contentIds) {
            didChange =
                this.deps.globalLogic.plugins.tags.removeTagFromContentEntityCache(
                    {
                        contentId,
                        tagId: tagNode.id,
                        emitCurrentContentEntityUpdated: true,
                    },
                ) || didChange
        }
        if (!didChange) {
            return
        }

        return this.persistenceQueue
            .run(async () => {
                for (const contentId of contentIds) {
                    try {
                        await this.deps.globalLogic.plugins.tags.persistTagRemovalForContentEntity(
                            {
                                tagId: tagNode.id,
                                contentId,
                            },
                        )
                    } catch (error) {
                        this.deps.services.logger.warn(
                            'Tag removal failed, reconciling...',
                            { error },
                        )
                        await this.reconcileContentEntityTags(contentIds)
                        throw error
                    }
                }
            })
            .catch((error) =>
                this.deps.services.logger.warn('Failed to unselect tag', {
                    error,
                }),
            )
    }

    private async reconcileContentEntityTags(contentIds: string[]) {
        if (contentIds.length === 0) {
            return
        }

        try {
            const tagsByContentId =
                await this.deps.bgModules.pageInteractions.getTagsForContentIds(
                    {
                        contentIds,
                    },
                )

            this.deps.globalLogic.reconcileContentEntityTagCache(
                tagsByContentId,
            )
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'tag-picker:reconcile-content-entity-tags',
                    errorClass: 'yellow',
                },
            })
            this.deps.services.logger.error(
                'Failed to reconcile content entity tags',
                { error },
            )
        }
    }

    getViewMenuActions(
        view: ViewListItem,
        snapshot = this.getRenderSnapshot(),
    ): ResourceRowMenuAction[] {
        const actions: ResourceRowMenuAction[] = [
            {
                id: 'add-view-to-ai',
                label: 'Add to AI',
                icon: BotIcon,
            },
        ]

        if (view.accessRole === 'owner' && snapshot.props.onEditView) {
            actions.push({
                id: 'edit-view',
                label: 'Edit',
                icon: SquarePenIcon,
            })
        }

        return actions
    }

    // DOM elements the picker's handlers read, set by ref callbacks.

    setSearchElement = (element: HTMLInputElement | null): void => {
        this.searchElement = element
    }

    setTagListElement = (element: HTMLDivElement | null): void => {
        this.tagListElement = element
    }

    setDragPreviewElement = (element: HTMLDivElement | null): void => {
        this.dragPreviewElement = element
    }

    setDragPreviewTitleElement = (element: HTMLSpanElement | null): void => {
        this.dragPreviewTitleElement = element
    }

    setDragPreviewHintElement = (element: HTMLSpanElement | null): void => {
        this.dragPreviewHintElement = element
    }

    private isTouchMode(): boolean {
        return !this.deps.globalLogic.state.deviceInfo
            .shouldUseHoverInteractions
    }

    private isMobileFullscreen(): boolean {
        return this.currentInputs.fullscreen === true && this.isTouchMode()
    }

    private isInMobileEditMode(): boolean {
        return this.isMobileFullscreen() && this.state.isMobileEditMode
    }

    private isReadOnly(): boolean {
        return this.currentInputs.readOnly === true
    }

    private isTagOnlyPicker(): boolean {
        return this.currentInputs.hideFolders === true
    }

    private findVisibleNode(rowId: string): TagPickerTreeNode | undefined {
        return this.getVisibleNodes().find(
            (candidate) => candidate.rowId === rowId,
        )
    }

    /** Focuses the search field, except on touch devices and in editors. */
    focusSearch = (): void => {
        if (this.isTouchMode()) {
            return
        }
        if (this.currentInputs.displayContext !== 'editor') {
            this.searchElement?.focus()
        }
    }

    focusSearchWithoutScroll = (): void => {
        this.searchElement?.focus({ preventScroll: true })
    }

    /** Keyboard navigation keeps focus in the search field. */
    private navigate(key: string): void {
        if (this.currentInputs.displayContext !== 'editor') {
            this.searchElement?.focus()
        }
        this.currentInputs.onNavigate?.(key)
    }

    /**
     * Escape and the popout's close control leave mobile edit mode, cancel
     * an open entry, or else close the picker.
     */
    closePopout = (): void => {
        if (this.isMobileFullscreen() && this.state.isMobileEditMode) {
            this.setMobileEditMode(false)
        } else if (this.state.editingTagId === 'new-entry') {
            this.cancelNewEntry()
        } else if (this.state.editingTagId) {
            this.cancelRename()
        } else {
            this.currentInputs.onEscape?.()
        }
    }

    addAutoTagRule = (tagId: string): void => {
        if (this.currentInputs.onAddAutoTagRule) {
            this.currentInputs.onAddAutoTagRule(tagId)
            return
        }
        this.openAutoTaggingManagerForTag(tagId)
    }

    chooseFavoriteAddMenuItem = (id: 'tag' | 'folder' | 'view'): void => {
        if (id === 'tag') {
            this.setFavoriteAddMode('tag')
            this.focusSearch()
        } else if (id === 'folder') {
            this.initiateRootFavoriteCreation('folder')
        } else {
            this.setFavoriteAddMode('view')
        }
        this.closeFavoriteAddMenu()
    }

    openFavoriteAddMenuFromEvent = (event: React.MouseEvent): void => {
        event.stopPropagation()
        const target = event.currentTarget
        if (target instanceof HTMLElement) {
            this.openFavoriteAddMenu(target)
        }
    }

    toggleViewRowExpansionFromEvent = (
        event: React.MouseEvent,
        rowId: string,
    ): void => {
        event.stopPropagation()
        this.toggleViewRowExpansion(rowId)
    }

    leaveRow = (rowId: string): void => {
        if (!this.isTouchMode() && this.state.focusedRowId === rowId) {
            this.setFocusedRowId(undefined)
        }
    }

    leaveSearchResultDropRow = (rowId: string): void => {
        if (
            this.state.dropTargetRowId === rowId &&
            this.state.dropPosition === 'inside'
        ) {
            this.handleSearchResultTagOrViewDragLeave()
        }
    }

    selectTagRow = (
        event: React.SyntheticEvent,
        rowId: string,
        tagNode: TagPickerTreeNode,
    ): void => {
        event.stopPropagation()
        if (this.isInMobileEditMode()) {
            this.setFocusedRowId(rowId)
            return
        }
        void this.selectTag(tagNode)
        this.focusSearch()
    }

    selectViewRow = (
        event: React.SyntheticEvent,
        rowId: string,
        view: ViewListItem,
    ): void => {
        event.stopPropagation()
        if (this.isInMobileEditMode()) {
            this.setFocusedRowId(rowId)
            return
        }
        void this.selectView(view)
        this.focusSearch()
    }

    /** Shift removes the item from its folder only; otherwise it is deleted. */
    deleteOrRemoveNode = (
        event: React.MouseEvent,
        tagNode: TagPickerTreeNode,
    ): void => {
        event.stopPropagation()
        const type = tagNode.type as 'tag' | 'folder'
        if (event.shiftKey) {
            this.requestRemoveMember({
                id: tagNode.id,
                name: tagNode.name,
                type,
                folderId: tagNode.parent_id,
            })
        } else {
            this.requestDeleteItem({
                id: tagNode.id,
                name: tagNode.name,
                type,
            })
        }
    }

    cancelEntryEdit = (event: React.MouseEvent, isNewEntry: boolean): void => {
        event.stopPropagation()
        if (isNewEntry) {
            this.cancelNewEntry()
        } else {
            this.cancelRename()
        }
        this.focusSearch()
    }

    confirmEntryEdit = (event: React.MouseEvent, isNewEntry: boolean): void => {
        event.stopPropagation()
        if (isNewEntry) {
            void this.confirmNewEntry()
        } else {
            void this.confirmRename()
        }
        this.focusSearch()
    }

    runTagMenuAction = (
        tag: TagEntity,
        action: ResourceRowMenuAction,
    ): void => {
        if (action.id === 'add-auto-tag-rule') {
            this.addAutoTagRule(tag.id)
            return
        }
        if (action.id !== 'add-to-ai') {
            return
        }
        this.currentInputs.events.emitDetached({
            type: 'dashboardMentionRequested',
            target: 'agent-chat',
            contentEntityId: createTagReferenceId(tag.id),
            routing: 'last-active-editor',
        })
    }

    runViewMenuAction = (
        view: ViewListItem,
        action: ResourceRowMenuAction,
    ): void => {
        const inputs = this.currentInputs
        if (action.id === 'add-view-to-ai') {
            if (inputs.onAddViewToAIChat) {
                inputs.onAddViewToAIChat(view)
                return
            }

            inputs.events.emitDetached({
                type: 'dashboardMentionRequested',
                target: 'agent-chat',
                contentEntityId: `view:${view.id}`,
                routing: 'last-active-editor',
            })
            return
        }

        if (action.id === 'edit-view') {
            inputs.onEditView?.(view)
        }
    }

    runResourcePickerRowMenuAction = (
        row: ResourcePickerRow,
        action: ResourceRowMenuAction,
    ): void => {
        const inputs = this.currentInputs
        if (action.id === 'remove-from-favourites') {
            const node = this.findVisibleNode(row.rowId)
            if (node != null && (node.type === 'tag' || node.type === 'view')) {
                void this.removeMemberFromFolder({
                    memberId: node.id,
                    folderId: node.parent_id,
                }).catch(() => {
                    this.currentInputs.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message: 'Could not remove the item from favourites.',
                    })
                })
                this.focusSearch()
            }
            return
        }
        if (row.type === 'view' && row.view != null) {
            this.runViewMenuAction(row.view, action)
            return
        }
        if (action.id === 'edit') {
            const node = this.findVisibleNode(row.rowId)
            if (node) {
                this.setEditingTag(node)
            }
            return
        }
        if (
            action.id === 'delete' &&
            (row.type === 'tag' || row.type === 'folder')
        ) {
            this.requestDeleteItem({
                id: row.id,
                name: row.title.toString(),
                type: row.type,
            })
            return
        }
        if (action.id === 'add-auto-tag-rule' && row.type === 'tag') {
            this.addAutoTagRule(row.id)
            return
        }
        if (action.id === 'add-to-ai' && row.type === 'tag') {
            inputs.events.emitDetached({
                type: 'dashboardMentionRequested',
                target: 'agent-chat',
                contentEntityId: createTagReferenceId(row.id),
                routing: 'last-active-editor',
            })
        }
    }

    runRowMenuItem = (
        event: React.MouseEvent,
        rowMenu: ResourcePickerRow | undefined,
        action: ResourceRowMenuAction,
    ): void => {
        event.stopPropagation()
        this.closeRowMenu()
        if (rowMenu != null) {
            this.runResourcePickerRowMenuAction(rowMenu, action)
        }
    }

    selectResourcePickerRow = (row: ResourcePickerRow): void => {
        const tagNode = this.findVisibleNode(row.rowId)
        if (this.isInMobileEditMode()) {
            this.setFocusedRowId(row.rowId)
            return
        }
        if (row.view != null && tagNode == null) {
            void this.selectView(row.view)
            this.focusSearch()
            return
        }
        if (tagNode) {
            void this.selectTag(tagNode)
            this.focusSearch()
            return
        }
        if (row.type === 'tag') {
            const tagRowNode: TagPickerTreeNode = {
                id: row.id,
                rowId: row.rowId,
                name: row.title,
                type: 'tag',
                isExpanded: false,
                depth: row.depth ?? 0,
                parent_id: '',
                position: 0,
            }
            void this.selectTag(tagRowNode)
            this.focusSearch()
        }
    }

    toggleResourcePickerRowExpansion = (row: ResourcePickerRow): void => {
        if (row.type === 'folder') {
            this.toggleFolderExpansion(row.id)
            this.focusSearch()
        } else if (row.type === 'view') {
            this.toggleViewRowExpansion(row.rowId)
        }
    }

    addFolderRowChild = (row: ResourcePickerRow, target: HTMLElement): void => {
        this.openFavoriteAddMenu(target, row.id)
    }

    // Desktop drag and drop of tree rows.

    private showDragPreview(
        event: React.DragEvent,
        tagNode: TagPickerTreeNode,
    ): void {
        const preview = this.dragPreviewElement
        const title = this.dragPreviewTitleElement
        const hint = this.dragPreviewHintElement
        if (preview == null || title == null || hint == null) {
            return
        }

        preview.style.display = 'flex'
        title.innerText = tagNode.name
        hint.style.display = tagNode.type === 'tag' ? 'inline' : 'none'
        event.dataTransfer.setDragImage(preview, 0, -5)
    }

    startRowDrag = (row: ResourcePickerRow, event: React.DragEvent): void => {
        const tagNode = this.findVisibleNode(row.rowId)
        if (!tagNode || this.isReadOnly()) {
            return
        }
        if (this.isSpecialTag(tagNode.id) && tagNode.type === 'tag') {
            return
        }
        if (event.dataTransfer) {
            this.showDragPreview(event, tagNode)
        }
        this.handleDragStart(tagNode)
    }

    endRowDrag = (row: ResourcePickerRow, event: React.DragEvent): void => {
        const tagNode = this.findVisibleNode(row.rowId)
        if (!tagNode) {
            return
        }
        event.stopPropagation()
        if (this.dragPreviewElement) {
            this.dragPreviewElement.style.display = 'none'
        }
        if (
            tagNode.type === 'create-tag' ||
            tagNode.type === 'create-folder' ||
            this.isReadOnly()
        ) {
            return
        }
        this.handleDragEnd()
    }

    dragOverRow = (row: ResourcePickerRow, event: React.DragEvent): void => {
        const node = this.findVisibleNode(row.rowId)
        if (!node) {
            if (
                row.type === 'tag' &&
                this.canDropSearchResultOnTagId(row.id, event)
            ) {
                this.handleSearchResultTagDragOver(
                    {
                        rowId: row.rowId,
                        tagId: row.id,
                        depth: row.depth ?? 0,
                    },
                    event,
                )
            }
            return
        }
        if (this.canDropSearchResultOnTagOrView(node, event)) {
            this.handleSearchResultTagOrViewDragOver(node.rowId, event)
            return
        }
        if (this.isSpecialTag(node.id) && node.type === 'folder') {
            return
        }
        if (
            node.type === 'create-tag' ||
            node.type === 'create-folder' ||
            this.isReadOnly() ||
            this.isTagOnlyPicker()
        ) {
            return
        }
        event.stopPropagation()
        this.handleDragOver(node.rowId, event)
    }

    dragLeaveRow = (row: ResourcePickerRow): void => {
        if (
            this.state.dropTargetRowId === row.rowId &&
            this.state.dropPosition === 'inside'
        ) {
            this.handleSearchResultTagOrViewDragLeave()
            return
        }
        const node = this.findVisibleNode(row.rowId)
        if (
            !node ||
            node.type === 'create-tag' ||
            node.type === 'create-folder' ||
            this.isReadOnly() ||
            this.isTagOnlyPicker()
        ) {
            return
        }
        this.handleDragLeave()
    }

    dropOnRow = (row: ResourcePickerRow, event: React.DragEvent): void => {
        const node = this.findVisibleNode(row.rowId)
        if (!node) {
            if (
                row.type === 'tag' &&
                this.canDropSearchResultOnTagId(row.id, event)
            ) {
                void this.handleSearchResultTagDrop(
                    {
                        rowId: row.rowId,
                        tagId: row.id,
                    },
                    event,
                )
            }
            return
        }
        if (this.canDropSearchResultOnTagOrView(node, event)) {
            void this.handleSearchResultTagOrViewDrop(node.rowId, event)
            return
        }
        if (this.isSpecialTag(node.id) && node.type === 'folder') {
            return
        }
        if (
            node.type === 'create-tag' ||
            node.type === 'create-folder' ||
            this.isReadOnly() ||
            this.isTagOnlyPicker()
        ) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        void this.handleDrop(node.rowId, event)
    }

    // Touch reordering in mobile edit mode, driven by window pointer events.

    private createMobileDragEvent(
        event: PointerEvent | React.PointerEvent,
        currentTarget: HTMLElement,
    ): React.DragEvent<HTMLElement> {
        return {
            preventDefault: () => event.preventDefault(),
            stopPropagation: () => event.stopPropagation(),
            currentTarget,
            clientX: event.clientX,
            clientY: event.clientY,
            shiftKey: event.shiftKey,
            dataTransfer: { dropEffect: 'move' },
        } as unknown as React.DragEvent<HTMLElement>
    }

    private getMobileDragTarget(
        event: PointerEvent | React.PointerEvent,
    ): { node: TagPickerTreeNode; element: HTMLElement } | undefined {
        const tagList = this.tagListElement
        if (!tagList) {
            return undefined
        }

        const rows = Array.from(
            tagList.querySelectorAll<HTMLElement>('[data-tag-picker-row-id]'),
        )
        if (rows.length === 0) {
            return undefined
        }

        const containingRow = rows.find((row) => {
            const rect = row.getBoundingClientRect()
            return (
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom
            )
        })
        const listRect = tagList.getBoundingClientRect()
        const fallbackRow =
            event.clientY < listRect.top
                ? rows[0]
                : event.clientY > listRect.bottom
                  ? rows[rows.length - 1]
                  : undefined
        const element = containingRow ?? fallbackRow
        if (!element) {
            return undefined
        }

        const rowId = element.dataset.tagPickerRowId
        const node = this.getVisibleNodes().find(
            (candidate) => candidate.rowId === rowId,
        )
        if (!node) {
            return undefined
        }

        return { node, element }
    }

    private updateMobileDragTarget(
        event: PointerEvent | React.PointerEvent,
    ): void {
        const dragState = this.mobileDragState
        if (!dragState) {
            return
        }

        const target = this.getMobileDragTarget(event)
        if (!target) {
            this.handleDragLeave()
            dragState.targetRowId = undefined
            return
        }

        if (
            this.isSpecialTag(target.node.id) &&
            target.node.type === 'folder'
        ) {
            this.handleDragLeave()
            dragState.targetRowId = undefined
            return
        }

        this.handleDragOver(
            target.node.rowId,
            this.createMobileDragEvent(event, target.element),
        )
        dragState.targetRowId =
            target.node.rowId === dragState.sourceRowId
                ? undefined
                : target.node.rowId
    }

    private removeMobileDragListeners(): void {
        window.removeEventListener(
            'pointermove',
            this.handleMobilePointerMove,
            true,
        )
        window.removeEventListener(
            'pointerup',
            this.handleMobilePointerUp,
            true,
        )
        window.removeEventListener(
            'pointercancel',
            this.handleMobilePointerCancel,
            true,
        )
    }

    private finishMobileDrag(event: PointerEvent, shouldDrop: boolean): void {
        const dragState = this.mobileDragState
        if (!dragState || dragState.pointerId !== event.pointerId) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.removeMobileDragListeners()
        if (dragState.handle.hasPointerCapture?.(event.pointerId)) {
            dragState.handle.releasePointerCapture(event.pointerId)
        }
        this.mobileDragState = null

        if (shouldDrop && dragState.targetRowId) {
            void this.handleDrop(dragState.targetRowId)
        } else {
            this.handleDragEnd()
        }
    }

    private handleMobilePointerMove = (event: PointerEvent): void => {
        const dragState = this.mobileDragState
        if (!dragState || dragState.pointerId !== event.pointerId) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.updateMobileDragTarget(event)
    }

    private handleMobilePointerUp = (event: PointerEvent): void => {
        this.finishMobileDrag(event, true)
    }

    private handleMobilePointerCancel = (event: PointerEvent): void => {
        this.finishMobileDrag(event, false)
    }

    startMobileReorder = (
        row: ResourcePickerRow,
        event: React.PointerEvent<HTMLButtonElement>,
    ): void => {
        const tagNode = this.findVisibleNode(row.rowId)
        if (
            !tagNode ||
            !this.isInMobileEditMode() ||
            this.isReadOnly() ||
            this.isTagOnlyPicker() ||
            event.button !== 0 ||
            this.isSpecialTag(tagNode.id)
        ) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.removeMobileDragListeners()
        event.currentTarget.setPointerCapture?.(event.pointerId)
        this.mobileDragState = {
            pointerId: event.pointerId,
            sourceRowId: tagNode.rowId,
            handle: event.currentTarget,
        }
        this.handleDragStart(tagNode)
        this.updateMobileDragTarget(event)
        window.addEventListener(
            'pointermove',
            this.handleMobilePointerMove,
            true,
        )
        window.addEventListener('pointerup', this.handleMobilePointerUp, true)
        window.addEventListener(
            'pointercancel',
            this.handleMobilePointerCancel,
            true,
        )
    }
}
