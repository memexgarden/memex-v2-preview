import {
    ScrollAreaPrimitive,
    ScrollBar,
} from '@/features/core/ui/coss/scroll-area'
import {
    InputGroup,
    InputGroupAddon,
} from '@/features/core/ui/coss/input-group'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Badge } from '@/features/core/ui/coss/badge'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'

import { Button } from '@/features/core/ui/coss/button'

import { Input } from '@/features/core/ui/coss/input'
import { Empty } from '@/features/core/ui/coss/empty'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import {
    SegmentedControl,
    SegmentedControlItem,
} from '@/features/core/ui/coss/segmented-control'
import { cn } from '@/features/core/ui/coss/lib/utils'

import {
    Avatar,
    UserProfileIdentity,
} from '@/features/core/ui/components/user-profile-identity'
import { ProfileCard } from '@/features/profile-card/common-exports'

import { TreeItemExpander } from '@/features/core/ui/project-registry/tree/tree'

import type { TagPickerLogicState } from './tag-picker-logic'

import { X_BOOKMARK_FOLDER_TAG_TYPE } from '@app/common/features/page-interactions/types'

import {
    Fragment,
    Suspense,
    useEffect,
    type AriaRole,
    type CSSProperties,
    type HTMLAttributeAnchorTarget,
    type KeyboardEvent as ReactKeyboardEvent,
    type MouseEvent,
    type ReactNode,
} from 'react'
import { TagPickerEditRow } from './edit-row'
import { buildTagNodeResourceRow } from './resource-row-mapper'

import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { TagPickerLogic, TagPickerLogicProps } from './tag-picker-logic'
import { TagPickerSearchInput } from './search-input'
import { getUntracked } from 'proxy-compare'
import {
    pickShownContentEntities,
    shouldEnableListModeToggle,
} from './tree-model'
import { getFlatFilterTagNodes } from './visible-nodes'

import type { ExtUIContextType } from '@/ui-scripts/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { buildLoadedContentEntityCacheEntries } from '@/ui-scripts/content-entity-cache'
import { shouldIncludeBottomSystemSafeArea } from '@/features/ui-environment/device-info'
import type { IconSource } from '@/features/icons/types'
import Icon from '@/features/icons/icon'
import { KeyDisplay } from '@/features/core/ui/components/key-display'

import {
    ResourceRow,
    ResourceRowSkeleton,
    type ResourceRowMenuAction,
} from '@/features/core/ui/components/resource-row'
import { ContextualActionHeader } from '@/features/contextual-actions/ui'

import { useResolvedImageCandidate } from '@/features/image-support/ui/use-resolved-image-candidate'

import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { ViewOptionsList } from '@/features/views/ui/view-options-list'
import {
    ResourcePickerList,
    type ResourcePickerListProps,
    type ResourcePickerRow,
    renderViewRowTitle,
} from '@/features/resource-picker/ui'
import { ConfirmationDialogView } from '@/features/core/ui/components/confirmation-dialog'
type ListMenuItem = {
    id?: string
    label: ReactNode
    content?: ReactNode
    icon?: IconSource
    iconComponent?: ReactNode
    iconOriginalImage?: boolean
    ariaLabel?: string
    title?: string
    disabled?: boolean
    selected?: boolean
    testId?: string
    tooltipContent?: ReactNode
    tooltipPlacement?: import('@/features/core/ui/components/overlay').Placement
    endAdornment?: ReactNode
    role?: AriaRole
    href?: string
    target?: HTMLAttributeAnchorTarget
    rel?: string
    onClick: (event: MouseEvent<HTMLElement>) => void
}

import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'

import { useFeatureFlag } from '@/features/feature-flags/ui'

import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import type { ViewListItem } from '@app/common/features/views/types'
import type { SharedResourceGrantListItem } from '@app/common/features/sharing/types'
import {
    BotIcon,
    CheckIcon,
    DotIcon,
    ListPlusIcon,
    PlusIcon,
    SquarePenIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

const TAG_PICKER_LOADING_SKELETON_ROWS = [
    { title: '62%' },
    { title: '48%' },
    { title: '56%' },
    { title: '68%' },
    { title: '52%' },
    { title: '61%' },
    { title: '44%' },
    { title: '57%' },
    { title: '62%' },
    { title: '48%' },
]

const AutoTaggingManagerOverlay = lazySurface(
    async () =>
        (await import('@/features/auto-tagging/ui')).AutoTaggingManagerOverlay,
)

const ResponsiveListMenu = lazySurface(
    async () =>
        (await import('@/features/core/ui/components/responsive-list-menu'))
            .ResponsiveListMenu,
)
const STICKY_SEARCH_SURFACE_CLASSES = {
    sidebar: 'bg-sidebar',
    popover: 'bg-popover',
    card: 'bg-card',
} as const

export interface TagPickerProps extends Omit<
    TagPickerLogicProps,
    keyof ExtUIContextType
> {
    noPopout?: boolean
    fullscreen?: boolean
    fullscreenTitle?: string
    hideFullscreenHeader?: boolean
    fullscreenHeaderMode?: 'back' | 'rightClose'
    fullscreenFooterInset?: string
    surfacePadding?: string
    maxHeight?: string
    autoFocusSearch?: boolean
    /** The owner renders its own search field and add control; it drives the picker through `query`, `onQueryChange` and `onSearchHandleChange`. */
    hideSearchField?: boolean
    /** The list spans its container's full width with no side or bottom inset. */
    edgeToEdgeList?: boolean
    /**
     * The list has no scroll area of its own and scrolls with its container
     * (the filter sidebar). An inner scroll area without a height limit would
     * be the list's scroll element and its virtualizer would mount every row.
     */
    scrollsWithContainer?: boolean
    /** The container's background, which the sticky search field repeats so it matches the surface around it. Defaults to the sidebar's. */
    stickySearchSurface?: 'sidebar' | 'popover' | 'card'
    /** Row look of the list; `filterSidebar` indents the rows' content in the dashboard filter sidebar. */
    listVariant?: ResourcePickerListProps['variant']
    searchPlaceholder?: string
    includeBottomSafeArea?: boolean
    allowAutoTagRuleActions?: boolean
    onAddAutoTagRule?: (tagId: string) => void
    onSurfaceElementChange?: (element: HTMLElement | null) => void
    imageResolverBgModules?: ExtUIContextType['bgModules']
}

export const TagPicker = (props: TagPickerProps) => {
    const context = useUIContext()
    const tagsState = useLogicState(context.globalLogic.plugins.tags)
    const viewsState = useLogicState(context.globalLogic.plugins.views)
    const autoTaggingState = useLogicState(
        context.globalLogic.plugins.autoTagging,
    )
    const globalState = useLogicState(context.globalLogic)
    // The list filters over every tag. Raw maps cost no read tracking per tag; the picker follows them by identity.
    const tagEntities =
        getUntracked(tagsState.tagEntities) ?? tagsState.tagEntities
    const tagFolders =
        getUntracked(tagsState.tagFolders) ?? tagsState.tagFolders
    const views = viewsState.views
    const autoTaggingRulesById = autoTaggingState.rulesById
    const deviceInfo = globalState.deviceInfo
    const currentContentEntity = globalState.currentContentEntity
    const contentEntities = pickShownContentEntities(
        globalState,
        props.contentIds,
    )
    const userId = globalState.user?.id
    const shouldUseHoverInteractions = deviceInfo.shouldUseHoverInteractions
    const isTouchMode = !shouldUseHoverInteractions
    const shouldUseTouchRowInteractions = isTouchMode
    const isMobileFullscreen = props.fullscreen === true && isTouchMode
    const inputSize = isTouchMode ? 'md' : 'sm'
    const includeBottomSafeArea =
        props.includeBottomSafeArea ??
        shouldIncludeBottomSystemSafeArea(deviceInfo)
    const tagListStyle: CSSProperties &
        Record<'--memex-tag-picker-bottom-safe-area', string> = {
        '--memex-tag-picker-bottom-safe-area': includeBottomSafeArea
            ? 'env(safe-area-inset-bottom, 0px)'
            : '0px',
        ...(props.edgeToEdgeList !== true &&
        (includeBottomSafeArea || props.fullscreenFooterInset)
            ? {
                  paddingBottom: `calc(var(--spacing) * ${props.noPopout ? 6 : 0} + var(--memex-tag-picker-bottom-safe-area) + ${props.fullscreenFooterInset ?? '0px'})`,
              }
            : {}),
    }
    const canUseNamedEntities = useFeatureFlag(
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    )

    const logicProps = {
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        shadowRoot: context.shadowRoot,
        ...props,
        contentEntityCache: {
            buildLoadedContentEntityCacheEntries,
        },
        canUseNamedEntities,
    }
    const logicInputs1: ConstructorParameters<
        typeof TagPickerLogic
    >[0]['initialInputs'] = logicProps
    const { logic, state } = useLogic({
        LogicClass: TagPickerLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: logicInputs1,
    })
    const {
        setSearchElement,
        setTagListElement,
        setLoadMoreSentinelElement,
        setDragPreviewElement,
        setDragPreviewTitleElement,
        setDragPreviewHintElement,
    } = logic
    const renderSnapshot = {
        state,
        props: logicProps,
        globalState: {
            currentContentEntity,
            contentEntities,
            user: userId == null ? null : { id: userId },
        },
        tags: { tagEntities, tagFolders },
        views: { views },
    }

    // Effect: document "click" listener that closes the open folder plus menus on a click anywhere.
    useEffect(() => {
        const handleClickOutside = () => logic.closePlusMenus()
        if (state.openPlusMenuFolderIds.size > 0) {
            document.addEventListener('click', handleClickOutside)
        }
        return () => document.removeEventListener('click', handleClickOutside)
    }, [state.openPlusMenuFolderIds, logic])

    const usesFlatFilterList =
        props.displayContext === 'searchFilters' &&
        props.hideFolders === true &&
        !(
            state.listMode === 'lastUsed' &&
            shouldEnableListModeToggle(renderSnapshot)
        )
    const displayedNodes = usesFlatFilterList
        ? getFlatFilterTagNodes(
              {
                  props: {
                      libraryResources: props.libraryResources,
                      tagEntities: props.tagEntities,
                      selectedTagIds: props.selectedTagIds,
                      canUseNamedEntities,
                  },
                  tags: { tagEntities, tagFolders },
                  state: {
                      serverTagIds: state.serverTagIds,
                      serverTagsLoadState: state.serverTagsLoadState,
                  },
              },
              state.query,
              props.readOnly,
          )
        : logic.getVisibleNodes(renderSnapshot)
    const displayedViews = logic.getVisibleViews(renderSnapshot)
    const shouldShowViewMode = logic.shouldEnableViewMode(renderSnapshot)
    const shouldShowListModeToggle =
        logic.shouldShowListModeToggle(renderSnapshot)
    const selectedTagIds =
        props.displayContext === 'searchFilters' && !props.contentIds
            ? new Set(props.selectedTagIds ?? [])
            : logic.getSelectedTagIds(renderSnapshot)
    const hasActiveLibraryAutoTaggingRules = Object.values(
        autoTaggingRulesById ?? {},
    ).some((rule) => rule.enabled)
    const isAutoTagging =
        hasActiveLibraryAutoTaggingRules &&
        props.contentIds?.some((contentId) => {
            const processing =
                globalState.contentProcessingByEntityId[contentId]
            return (
                processing?.overallStatus !== 'failed' &&
                (processing?.autoTaggingStatus === 'pending' ||
                    processing?.autoTaggingStatus === 'running')
            )
        })
    const hasAutoTaggingFailure =
        hasActiveLibraryAutoTaggingRules &&
        props.contentIds?.some(
            (contentId) =>
                globalState.contentProcessingByEntityId[contentId]
                    ?.autoTaggingStatus === 'failed',
        )
    const currentUserId = userId?.trim()
    const stopKeyPropagation = (
        event: ReactKeyboardEvent<HTMLInputElement>,
    ) => {
        event.stopPropagation()
    }

    const lowerSearch = state.query.trim().toLowerCase()
    const hasExactMatch = displayedNodes.some(
        (node) => node.name.toLowerCase() === lowerSearch,
    )
    const canCreate = !!lowerSearch && !hasExactMatch
    const isReadOnly = props.readOnly === true
    const isTagOnlyPicker = props.hideFolders === true
    const allowAutoTagRuleActions = props.allowAutoTagRuleActions !== false
    const shouldShowFavoritesAddControl =
        props.displayContext === 'searchFilters' &&
        props.noPopout === true &&
        !isReadOnly &&
        !isTagOnlyPicker
    const shouldRenderFavoriteAddPopout =
        props.noPopout === true &&
        state.favoriteAddMode != null &&
        state.favoriteAddPopoutTarget != null
    const inlineFavoriteAddMode = shouldRenderFavoriteAddPopout
        ? undefined
        : state.favoriteAddMode
    const shouldShowPickerSearch = inlineFavoriteAddMode !== 'view'
    const shouldRenderPickerSearch =
        props.displayContext !== 'editor' &&
        shouldShowPickerSearch &&
        props.hideSearchField !== true
    const shouldAutoFocusSearch =
        props.autoFocusSearch !== false &&
        (!props.noPopout || props.autoFocusSearch === true)
    // Effect: animation frame that focuses the search field after it renders, without scrolling.
    useEffect(() => {
        if (!shouldRenderPickerSearch || !shouldAutoFocusSearch) {
            return
        }

        const frame = window.requestAnimationFrame(
            logic.focusSearchWithoutScroll,
        )

        return () => window.cancelAnimationFrame(frame)
    }, [logic, shouldAutoFocusSearch, shouldRenderPickerSearch])

    const favoriteAddViews = props.favoriteAddViews ?? []
    // The items' actions run in logic.chooseFavoriteAddMenuItem.
    const favoriteAddMenuItems = [
        { id: 'tag', label: 'Tag' },
        { id: 'folder', label: 'Folder' },
        { id: 'view', label: 'View' },
    ] as const
    const isMobileEditMode = isMobileFullscreen && state.isMobileEditMode
    const fullscreenHeaderMode = props.fullscreenHeaderMode ?? 'back'
    const loadingSkeleton = (
        <div
            aria-label={'Loading tags and folders'}
            data-testid={'tag-picker-loading-skeleton'}
            data-feature-part={'TagPickerLoadingSkeleton'}
            className={cn('flex flex-col gap-1 py-1 px-0', undefined)}
        >
            {TAG_PICKER_LOADING_SKELETON_ROWS.map((row, index) => (
                <Skeleton
                    key={index}
                    data-testid={'tag-picker-loading-skeleton-row'}
                />
            ))}
        </div>
    )

    const renderFavoriteAddPanel = (
        mode: NonNullable<typeof state.favoriteAddMode>,
    ) => {
        if (mode === 'view') {
            return (
                <div
                    data-feature-part={'FavoriteAddPanel'}
                    className={cn('flex flex-col gap-1 p-2', undefined)}
                >
                    {favoriteAddViews.length > 0 ? (
                        <ViewOptionsList
                            context="favoriteAdd"
                            views={favoriteAddViews}
                            showSearch
                            searchPlacement="top"
                            autoFocusSearch={!isTouchMode}
                            includeAllContentOption={false}
                            ariaLabel="Add views to favourites"
                            onAddViewToFavorites={(view) => {
                                void logic.addViewToFavoritesTop(view.id)
                            }}
                        />
                    ) : (
                        <Empty>No views found</Empty>
                    )}
                </div>
            )
        }

        return null
    }

    const mobileEditAction =
        isMobileFullscreen && !isReadOnly && !state.isMobileEditMode ? (
            <Button
                size={'sm'}
                onClick={(event) => {
                    event.stopPropagation()
                    logic.setMobileEditMode(true)
                }}
                variant={'ghost'}
            >
                {'Edit'}
            </Button>
        ) : isMobileFullscreen && state.isMobileEditMode ? (
            <Button
                size={'sm'}
                onClick={(event) => {
                    event.stopPropagation()
                    logic.setMobileEditMode(false)
                }}
                variant={'ghost'}
            >
                {'Exit'}
            </Button>
        ) : null

    const renderExpandedViewTagRows = (
        view: ViewListItem,
        viewRowId: string,
        depth: number,
    ) =>
        logic.isViewRowExpanded(viewRowId, renderSnapshot)
            ? logic
                  .getViewTagEntities(view, renderSnapshot)
                  .map((tag, index) =>
                      renderExpandedViewTagRow(
                          view,
                          viewRowId,
                          depth,
                          tag,
                          index,
                      ),
                  )
            : null

    const renderExpandedViewTagRow = (
        view: ViewListItem,
        viewRowId: string,
        depth: number,
        tag: ReturnType<typeof logic.getViewTagEntities>[number],
        index: number,
    ) => {
        const tagRowId = `${viewRowId}-tag-${tag.id}-${index}`
        const tagUserId = tag.user_id?.trim()
        const isNonOwnedTag =
            tagUserId != null &&
            currentUserId != null &&
            tagUserId !== currentUserId
        const sharedTagOwnerAvatar = isNonOwnedTag ? (
            <SharedTagOwnerAvatar view={view} userId={tagUserId} />
        ) : undefined
        const tagNode = {
            id: tag.id,
            rowId: tagRowId,
            name: tag.name,
            type: 'tag' as const,
            user_id: tag.user_id,
            isExpanded: false,
            depth,
            parent_id: viewRowId,
            position: index,
        }
        const isSelected = selectedTagIds.has(tag.id)
        const rowMenuActions: ResourceRowMenuAction[] = [
            ...(allowAutoTagRuleActions &&
            !isNonOwnedTag &&
            !logic.isSpecialTag(tag.id, renderSnapshot)
                ? [
                      {
                          id: 'add-auto-tag-rule',
                          label: 'Add Rule',
                          icon: ListPlusIcon,
                      },
                  ]
                : []),
            {
                id: 'add-to-ai',
                label: 'Add to AI',
                icon: BotIcon,
                tooltip: 'Ask questions about anything with this tag',
            },
        ]

        return (
            <ResourceRow
                key={tagRowId}
                itemType="tag"
                title={tag.name}
                highlighted={state.focusedRowId === tagRowId}
                selected={isSelected}
                touchMode={isTouchMode}
                dropTarget={state.dropTargetRowId === tagRowId}
                dropPosition={
                    state.dropTargetRowId === tagRowId
                        ? state.dropPosition
                        : undefined
                }
                leadingControl={<DotIcon size={'12px'} className="shrink-0" />}
                trailingContent={sharedTagOwnerAvatar}
                menuButtonPosition={
                    sharedTagOwnerAvatar != null ? 'beforeTrailing' : undefined
                }
                menuActions={rowMenuActions}
                menuAriaLabel={`Tag actions for "${tag.name}"`}
                onMenuAction={(action) => logic.runTagMenuAction(tag, action)}
                data-view-expanded-tag-row-id={tagRowId}
                depth={depth}
                onMouseEnter={() =>
                    shouldUseHoverInteractions
                        ? logic.setFocusedRowId(tagRowId)
                        : undefined
                }
                onMouseLeave={() => logic.leaveRow(tagRowId)}
                onDragOver={(event) =>
                    logic.handleSearchResultTagDragOver(
                        {
                            rowId: tagRowId,
                            tagId: tag.id,
                            depth,
                        },
                        event,
                    )
                }
                onDragLeave={() => logic.leaveSearchResultDropRow(tagRowId)}
                onDrop={(event) => {
                    void logic.handleSearchResultTagDrop(
                        {
                            rowId: tagRowId,
                            tagId: tag.id,
                        },
                        event,
                    )
                }}
                onClick={(event) =>
                    logic.selectTagRow(event, tagRowId, tagNode)
                }
            />
        )
    }

    const renderEditRow = (tagNode: (typeof displayedNodes)[number]) => (
        <TagPickerEditRow
            key={tagNode.rowId}
            tagNode={tagNode}
            state={state}
            logic={logic}
            isTouchMode={isTouchMode}
            stopKeyPropagation={stopKeyPropagation}
        />
    )

    // The fields the list reads to key, place and pin a row. The list asks
    // `tagNodeRowDetails` for the rest only for the rows that it renders.
    const tagNodeToResourceRow = (
        tagNode: (typeof displayedNodes)[number],
    ): ResourcePickerRow =>
        buildTagNodeResourceRow({
            tagNode,
            state,
            selectedTagIds,
            selectedViewId: props.selectedViewId,
            rowElementIdPrefix: logic.rowElementIdPrefix,
            isReadOnly,
            isTagOnlyPicker,
            isTouchMode,
            isMobileEditMode,
            renderEditRow,
        })

    const tagNodeRowDetails = (
        tagNode: (typeof displayedNodes)[number],
    ): Partial<ResourcePickerRow> => {
        const isCreationItem =
            tagNode.type === 'create-tag' || tagNode.type === 'create-folder'
        const isStaticFolderMember = tagNode.type === 'view'
        const isRemovableFavoriteMember =
            !isReadOnly &&
            state.listMode === 'favourites' &&
            !tagNode.isPinnedSelection &&
            (tagNode.type === 'tag' || tagNode.type === 'view')
        const viewForNode =
            tagNode.type === 'view'
                ? logic.getViewById(tagNode.id, renderSnapshot)
                : undefined
        const sharedTagOwnerView =
            tagNode.type === 'tag'
                ? logic.getSharedTagOwnerView(tagNode.id, renderSnapshot)
                : undefined
        const sharedTagOwnerUserId =
            tagNode.type === 'tag' ? tagNode.user_id?.trim() : undefined
        const isNonOwnedTag =
            tagNode.type === 'tag' &&
            sharedTagOwnerUserId != null &&
            currentUserId != null &&
            sharedTagOwnerUserId !== currentUserId
        const sharedTagOwnerAvatar = isNonOwnedTag ? (
            <SharedTagOwnerAvatar
                view={sharedTagOwnerView}
                userId={sharedTagOwnerUserId}
            />
        ) : undefined
        const tagForNode =
            tagNode.type === 'tag'
                ? logic.getTagEntityById(tagNode.id, renderSnapshot)
                : undefined
        const rowMenuActions: ResourceRowMenuAction[] = []
        if (isRemovableFavoriteMember) {
            rowMenuActions.push({
                id: 'remove-from-favourites',
                label: 'Remove from favourites',
                icon: XIcon,
            })
        }
        if (tagNode.type === 'view' && viewForNode != null) {
            rowMenuActions.push(
                ...logic.getViewMenuActions(viewForNode, renderSnapshot),
            )
        }
        if (tagNode.type === 'tag' && !isCreationItem) {
            if (
                !isReadOnly &&
                !isNonOwnedTag &&
                !logic.isSpecialTag(tagNode.id, renderSnapshot)
            ) {
                rowMenuActions.push({
                    id: 'edit',
                    label: 'Edit',
                    icon: SquarePenIcon,
                })
                rowMenuActions.push({
                    id: 'delete',
                    label: 'Delete',
                    icon: Trash2Icon,
                })
            }
            if (
                allowAutoTagRuleActions &&
                !isNonOwnedTag &&
                !logic.isSpecialTag(tagNode.id, renderSnapshot)
            ) {
                rowMenuActions.push({
                    id: 'add-auto-tag-rule',
                    label: 'Add Rule',
                    icon: ListPlusIcon,
                })
            }
            rowMenuActions.push({
                id: 'add-to-ai',
                label: 'Add to AI',
                icon: BotIcon,
                tooltip: 'Ask questions about anything with this tag',
            })
        }
        if (tagNode.type === 'folder' && !isCreationItem && !isReadOnly) {
            if (!logic.isSpecialTag(tagNode.id, renderSnapshot)) {
                rowMenuActions.push({ id: 'edit', label: 'Edit' })
                rowMenuActions.push({ id: 'delete', label: 'Delete' })
            }
        }

        const showMobileRowEditActions =
            isMobileEditMode &&
            !isCreationItem &&
            !isStaticFolderMember &&
            !isReadOnly

        return {
            ...(tagForNode?.tag_type === X_BOOKMARK_FOLDER_TAG_TYPE
                ? {
                      leadingIcon: <Icon icon={'xLogo'} size={'14px'} />,
                      subtitle: 'X folder',
                  }
                : {}),
            view: viewForNode,
            tag: tagForNode,
            writerGrants:
                viewForNode?.sharing?.grants.filter(
                    (grant) => grant.role === 'writer',
                ) ?? [],
            trailingContent:
                !isCreationItem && !isStaticFolderMember
                    ? sharedTagOwnerAvatar
                    : undefined,
            menuButtonPosition:
                sharedTagOwnerAvatar != null ? 'beforeTrailing' : undefined,
            menuActions: rowMenuActions,
            menuAriaLabel: `${tagNode.type === 'folder' ? 'Folder' : tagNode.type === 'view' ? 'View' : 'Tag'} actions for "${tagNode.name}"`,
            viewTagRows:
                viewForNode != null
                    ? logic
                          .getViewTagEntities(viewForNode, renderSnapshot)
                          .map((tag, tagIndex) => {
                              const rowId = `${tagNode.rowId}-tag-${tag.id}-${tagIndex}`
                              const sharedTagOwnerView =
                                  logic.getSharedTagOwnerView(
                                      tag.id,
                                      renderSnapshot,
                                  )
                              const sharedTagOwnerUserId = tag.user_id?.trim()
                              const isNonOwnedTag =
                                  sharedTagOwnerUserId != null &&
                                  currentUserId != null &&
                                  sharedTagOwnerUserId !== currentUserId
                              const sharedTagOwnerAvatar = isNonOwnedTag ? (
                                  <SharedTagOwnerAvatar
                                      view={sharedTagOwnerView}
                                      userId={sharedTagOwnerUserId}
                                  />
                              ) : undefined
                              const menuActions: ResourceRowMenuAction[] = []
                              if (
                                  allowAutoTagRuleActions &&
                                  !isNonOwnedTag &&
                                  !logic.isSpecialTag(tag.id, renderSnapshot)
                              ) {
                                  menuActions.push({
                                      id: 'add-auto-tag-rule',
                                      label: 'Add Rule',
                                      icon: ListPlusIcon,
                                  })
                              }
                              if (
                                  !isReadOnly &&
                                  !isNonOwnedTag &&
                                  !logic.isSpecialTag(tag.id, renderSnapshot)
                              ) {
                                  menuActions.push({
                                      id: 'delete',
                                      label: 'Delete',
                                      icon: Trash2Icon,
                                  })
                              }
                              menuActions.push({
                                  id: 'add-to-ai',
                                  label: 'Add to AI',
                                  icon: BotIcon,
                                  tooltip:
                                      'Ask questions about anything with this tag',
                              })
                              return {
                                  id: tag.id,
                                  rowId,
                                  type: 'tag' as const,
                                  title: tag.name,
                                  selected: selectedTagIds.has(tag.id),
                                  depth: tagNode.depth + 1,
                                  dropTarget: state.dropTargetRowId === rowId,
                                  dropPosition:
                                      state.dropTargetRowId === rowId
                                          ? state.dropPosition
                                          : undefined,
                                  dropDepth: state.dropDepth,
                                  tag,
                                  trailingContent: sharedTagOwnerAvatar,
                                  menuButtonPosition:
                                      sharedTagOwnerAvatar != null
                                          ? 'beforeTrailing'
                                          : undefined,
                                  menuActions,
                                  dataAttributes: {
                                      'data-view-expanded-tag-row-id': rowId,
                                  },
                              }
                          })
                    : undefined,
        }
    }

    const renderEditingResourcePickerRow = (
        editingRowId: string,
    ): ResourcePickerRow => {
        const editingNode = {
            id: 'new-entry',
            rowId: editingRowId,
            name: state.newEntryName ?? '',
            type:
                state.creatingType === 'folder'
                    ? ('folder' as const)
                    : ('tag' as const),
            isExpanded: false,
            depth: 0,
            parent_id: state.creatingInFolderId ?? '',
            position: Infinity,
        }
        return {
            id: editingNode.id,
            rowId: editingNode.rowId,
            type:
                state.creatingType === 'folder'
                    ? 'create-folder'
                    : 'create-tag',
            title: editingNode.name,
            customContent: renderEditRow(editingNode),
        }
    }

    const renderStandaloneViewRow = (view: ViewListItem, index: number) => {
        const rowId = `view-list-${view.id}-${index}`
        const menuActions = logic.getViewMenuActions(view, renderSnapshot)
        // A view expands to its tag rows, so it has a caret only when it has some.
        const hasTags =
            logic.getViewTagEntities(view, renderSnapshot).length > 0
        const isExpanded =
            hasTags && logic.isViewRowExpanded(rowId, renderSnapshot)

        return (
            <Fragment key={rowId}>
                <ResourceRow
                    itemType="view"
                    title={renderViewRowTitle(view.title, view.favicon)}
                    highlighted={state.focusedRowId === rowId}
                    selected={view.id === props.selectedViewId}
                    touchMode={isTouchMode}
                    aria-expanded={hasTags ? isExpanded : undefined}
                    leadingControl={
                        hasTags ? (
                            <TreeItemExpander
                                expanded={isExpanded}
                                label={`view "${view.title}"`}
                                onToggle={() =>
                                    logic.toggleViewRowExpansion(rowId)
                                }
                            />
                        ) : undefined
                    }
                    menuActions={menuActions}
                    menuAriaLabel={`View actions for "${view.title}"`}
                    onMenuAction={(action) =>
                        logic.runViewMenuAction(view, action)
                    }
                    data-tag-picker-row-id={rowId}
                    onMouseEnter={() =>
                        shouldUseHoverInteractions
                            ? logic.setFocusedRowId(rowId)
                            : undefined
                    }
                    onMouseLeave={() => logic.leaveRow(rowId)}
                    onClick={(event) => logic.selectViewRow(event, rowId, view)}
                />
                {renderExpandedViewTagRows(view, rowId, 1)}
            </Fragment>
        )
    }

    const displayedResourcePickerRows = displayedNodes.map((tagNode) =>
        tagNodeToResourceRow(tagNode),
    )
    const displayedNodesByRowId = new Map<
        string,
        (typeof displayedNodes)[number]
    >(displayedNodes.map((tagNode) => [tagNode.rowId, tagNode]))
    const resolveResourcePickerRow = (
        row: ResourcePickerRow,
    ): ResourcePickerRow => {
        const tagNode = displayedNodesByRowId.get(row.rowId)
        return tagNode == null || row.customContent != null
            ? row
            : { ...row, ...tagNodeRowDetails(tagNode) }
    }
    const editingRowId = state.editingRowId
    // A new tag or folder being named is shown even where the list hides it.
    const resourcePickerRows: ResourcePickerRow[] =
        editingRowId &&
        !displayedResourcePickerRows.some((row) => row.rowId === editingRowId)
            ? [
                  ...displayedResourcePickerRows,
                  renderEditingResourcePickerRow(editingRowId),
              ]
            : displayedResourcePickerRows
    // Only the row that owns the open menu, or the view row of its tag row.
    const rowMenuRowId = state.rowMenuRowId
    const rowMenu =
        rowMenuRowId == null
            ? undefined
            : findResourcePickerRow(
                  resourcePickerRows
                      .filter(
                          (row) =>
                              rowMenuRowId === row.rowId ||
                              rowMenuRowId.startsWith(`${row.rowId}-`),
                      )
                      .map(resolveResourcePickerRow),
                  rowMenuRowId,
              )
    const rowMenuItems: ListMenuItem[] = (rowMenu?.menuActions ?? []).map(
        (action) => ({
            id: action.id,
            label: action.label,
            icon: action.icon,
            disabled: action.disabled,
            testId: action.testId,
            title:
                typeof action.tooltip === 'string' ? action.tooltip : undefined,
            tooltipContent: action.tooltip,
            role: 'menuitem',
            onClick: (event) => logic.runRowMenuItem(event, rowMenu, action),
        }),
    )

    const menuOverlay1 = useOverlay({
        kind: 'menu',
        isOpen: Boolean(state.favoriteAddMenuTarget),
        onClose: logic.closeFavoriteAddMenu,
        targetRef: state.favoriteAddMenuTarget,
        placement: 'bottom-end',
        portalContainer: context.shadowRoot,
    })
    const popoverOverlay1 = useOverlay({
        kind: 'popover',
        isOpen: Boolean(
            shouldRenderFavoriteAddPopout && state.favoriteAddMode !== 'tag',
        ),
        onClose: logic.closeFavoriteAddPopout,
        targetRef: state.favoriteAddPopoutTarget,
        placement: props.placement,
    })
    const isPaginatedTagList =
        props.libraryResources == null &&
        props.tagEntities == null &&
        (usesFlatFilterList ||
            (shouldShowListModeToggle && state.listMode === 'lastUsed') ||
            state.query.trim().length > 0)
    const isSearchingServerTags =
        props.libraryResources == null &&
        props.tagEntities == null &&
        state.serverTagsLoadState === 'running' &&
        !state.isLoadingMoreServerTags
    const tagLoadError =
        state.serverTagsLoadState === 'error'
            ? (state.serverTagsLoadError ?? 'Could not load tags')
            : state.loadState === 'error'
              ? (state.loadError ?? 'Could not load tags')
              : null

    // The list's rows, in the sidebar's scroll or in the picker's own scroll area.
    const tagListContent = (
        <div
            style={tagListStyle}
            className={cn(
                'pt-1',
                props.noPopout ? 'px-3 pb-6' : 'pb-0',
                props.fullscreen && 'px-4',
                props.edgeToEdgeList === true && 'px-0 pb-0',
            )}
        >
            {isAutoTagging ? (
                <Alert
                    role={'status'}
                    aria-live={'polite'}
                    data-feature-part={'TagPickerProcessingStatus'}
                    className={cn('flex items-center', undefined)}
                >
                    <Spinner
                        className="size-4"
                        role="status"
                        aria-label="Loading"
                    />
                    <span>Auto-tagging this page…</span>
                </Alert>
            ) : hasAutoTaggingFailure ? (
                <Alert
                    role={'alert'}
                    data-feature-part={'TagPickerProcessingStatus'}
                    className={cn('flex items-center', undefined)}
                >
                    Auto-tagging failed for this page
                </Alert>
            ) : null}
            {inlineFavoriteAddMode === 'view' ? (
                renderFavoriteAddPanel(inlineFavoriteAddMode)
            ) : !shouldShowListModeToggle && state.pickerMode === 'views' ? (
                state.viewLoadState === 'running' ||
                state.viewLoadState === 'pristine' ? (
                    loadingSkeleton
                ) : (
                    <>
                        {displayedViews.length === 0 && (
                            <Empty>No views found</Empty>
                        )}
                        {displayedViews.map(renderStandaloneViewRow)}
                    </>
                )
            ) : state.loadState === 'running' ||
              state.loadState === 'pristine' ? (
                loadingSkeleton
            ) : (
                <>
                    {tagLoadError != null ? (
                        <Alert
                            variant="error"
                            data-feature-part="TagPickerLoadError"
                            className="mb-2"
                        >
                            <AlertDescription>{tagLoadError}</AlertDescription>
                            <AlertAction>
                                <Button
                                    size="xs"
                                    variant="outline"
                                    onClick={logic.retryServerTagLoad}
                                >
                                    Retry
                                </Button>
                            </AlertAction>
                        </Alert>
                    ) : null}
                    {displayedNodes.length === 0 &&
                        isSearchingServerTags &&
                        tagLoadError == null && (
                            <div className="flex justify-center py-2">
                                <Spinner
                                    role="status"
                                    aria-label="Loading tags"
                                />
                            </div>
                        )}
                    {displayedNodes.length === 0 &&
                        (!canCreate || isReadOnly) &&
                        !isSearchingServerTags &&
                        tagLoadError == null && <Empty>No tags found</Empty>}
                    {resourcePickerRows.length > 0 ? (
                        <ResourcePickerList
                            rows={resourcePickerRows}
                            resolveRow={resolveResourcePickerRow}
                            variant={props.listVariant}
                            mode={
                                props.contentIds?.length
                                    ? 'content-add'
                                    : props.displayContext === 'searchFilters'
                                      ? 'filter'
                                      : isReadOnly
                                        ? 'readonly'
                                        : 'favorite-add'
                            }
                            filterRows={false}
                            touchMode={shouldUseTouchRowInteractions}
                            imageResolverBgModules={
                                props.imageResolverBgModules ??
                                context.bgModules
                            }
                            internalReorderEnabled={
                                !isReadOnly && !isTagOnlyPicker
                            }
                            searchResultDropEnabled={!isReadOnly}
                            folderMemberDropEnabled={
                                !isReadOnly && !isTagOnlyPicker
                            }
                            onToggleRowExpansion={
                                logic.toggleResourcePickerRowExpansion
                            }
                            onAddFolderChild={logic.addFolderRowChild}
                            onReorderHandlePointerDown={
                                logic.startMobileReorder
                            }
                            onMenuAction={logic.runResourcePickerRowMenuAction}
                            openMenuRowId={state.rowMenuRowId}
                            onMenuOpen={(row, target) =>
                                logic.openRowMenu(row.rowId, target)
                            }
                            onSelectRow={logic.selectResourcePickerRow}
                            onRowMouseEnter={(row) =>
                                shouldUseHoverInteractions
                                    ? logic.setFocusedRowId(row.rowId)
                                    : undefined
                            }
                            onRowMouseLeave={(row) => logic.leaveRow(row.rowId)}
                            onRowDragStart={logic.startRowDrag}
                            onRowDragOver={logic.dragOverRow}
                            onRowDragLeave={logic.dragLeaveRow}
                            onRowDrop={logic.dropOnRow}
                            onRowDragEnd={logic.endRowDrag}
                        />
                    ) : null}
                    {isSearchingServerTags && displayedNodes.length > 0 ? (
                        <div className="flex justify-center py-1">
                            <Spinner role="status" aria-label="Loading tags" />
                        </div>
                    ) : isPaginatedTagList && state.serverTagsHasMore ? (
                        <div
                            ref={setLoadMoreSentinelElement}
                            aria-hidden={
                                state.isLoadingMoreServerTags
                                    ? undefined
                                    : 'true'
                            }
                            className={
                                state.isLoadingMoreServerTags
                                    ? 'flex justify-center py-1'
                                    : 'h-px w-full'
                            }
                        >
                            {state.isLoadingMoreServerTags ? (
                                <Spinner
                                    role="status"
                                    aria-label="Loading more tags"
                                />
                            ) : null}
                        </div>
                    ) : null}
                </>
            )}
        </div>
    )
    const inner = (
        <>
            <div
                ref={setDragPreviewElement}
                data-feature-part={'DragPreviewContainer'}
                className={cn(
                    'fixed -top-250 -left-250 hidden items-center pointer-events-none z-10000',
                    undefined,
                )}
            >
                <Badge
                    data-feature-part={'DragPreview'}
                    className="flex items-center ml-6"
                >
                    <span
                        ref={setDragPreviewTitleElement}
                        data-feature-part={'DragPreviewTitle'}
                        className="max-w-12.5 whitespace-nowrap overflow-hidden text-ellipsis"
                    />
                    <span
                        ref={setDragPreviewHintElement}
                        data-feature-part={'DragPreviewHint'}
                        className="whitespace-nowrap"
                    >
                        <span
                            data-feature-part={'CopyHint'}
                            className="ml-2 whitespace-nowrap"
                        >
                            +shift to duplicate
                        </span>
                    </span>
                </Badge>
            </div>
            <div
                data-feature-part={'PickerContainer'}
                className={cn(
                    'flex flex-col overflow-visible flex-1',
                    props.displayContext === 'searchFilters'
                        ? cn(
                              '',
                              'w-full',
                              'min-w-0',
                              'max-w-full',
                              'max-h-none',
                              'flex-auto',
                          )
                        : '',
                    props.maxHeight
                        ? cn('overflow-x-hidden', 'overflow-y-auto')
                        : '',
                    undefined,
                )}
                style={{
                    minWidth: '100%',
                    width: props.fullscreen ? '100%' : 'auto',
                    height: props.fullscreen ? '100%' : 'auto',
                    padding: props.surfacePadding ?? '0',
                    maxHeight: props.fullscreen
                        ? 'none'
                        : (props.maxHeight ??
                          (props.displayContext === 'searchFilters' &&
                          props.noPopout
                              ? 'none'
                              : props.noPopout
                                ? '400px'
                                : // Fits the popover's available height (minus its py-4 and border) so the list scrolls, not the popover.
                                  'min(400px, calc(var(--available-height, 400px) - 2rem - 2px))')),
                }}
            >
                {props.fullscreen && !props.hideFullscreenHeader && (
                    <ContextualActionHeader
                        className="bg-transparent"
                        title={props.fullscreenTitle ?? 'Tags'}
                        onBack={logic.closePopout}
                        hideBackButton={fullscreenHeaderMode === 'rightClose'}
                        onClose={
                            fullscreenHeaderMode === 'rightClose'
                                ? logic.closePopout
                                : undefined
                        }
                        closeAriaLabel="Close tag picker"
                        backAriaLabel={
                            isMobileFullscreen && state.isMobileEditMode
                                ? 'Exit tag edit mode'
                                : 'Close tag picker'
                        }
                    />
                )}
                <div
                    onDragOver={logic.handleHeaderDragOver}
                    onDrop={logic.handleListDrop}
                    data-feature-part={'SearchContainer'}
                    className={cn(
                        'pb-1',
                        props.noPopout && 'px-3 pt-3',
                        props.displayContext === 'searchFilters'
                            ? cn('p-0', 'min-w-0', 'max-w-full')
                            : '',
                        // In the sidebar the list scrolls with the sidebar: the search field stays near its top, below the scroll fade (`top-6` is the fade's height), and its padding (not a margin) keeps the rows from showing through the gap below it.
                        props.displayContext === 'searchFilters' &&
                            (props.scrollsWithContainer === true
                                ? cn(
                                      'sticky top-6 z-10 pb-1.5',
                                      STICKY_SEARCH_SURFACE_CLASSES[
                                          props.stickySearchSurface ?? 'sidebar'
                                      ],
                                  )
                                : 'mb-1.5'),
                        // In a bottom sheet without a header, the search field clears the sheet's drag bar. `py-*` must not sit beside it: a lazy chunk's utility sheet that repeats `py-2` would win over `pt-6`.
                        props.fullscreen &&
                            (props.hideFullscreenHeader
                                ? 'px-4 pt-6 pb-2'
                                : 'px-4 py-2'),
                        props.hideSearchField === true && 'hidden',
                        // Without its field (the editor's `#` picker) the container would leave only its padding above the list.
                        !shouldRenderPickerSearch && 'hidden',
                    )}
                >
                    {shouldRenderPickerSearch ? (
                        <>
                            <InputGroup
                                data-feature-part={'SearchFieldSlot'}
                                className={cn(
                                    'relative w-full min-w-0',
                                    undefined,
                                )}
                            >
                                <TagPickerSearchInput
                                    placeholder={getSearchPlaceholder({
                                        searchPlaceholder:
                                            props.searchPlaceholder,
                                        shouldShowListModeToggle,
                                        shouldShowViewMode,
                                        isReadOnly,
                                        favoriteAddMode: inlineFavoriteAddMode,
                                    })}
                                    logic={logic}
                                    onKeyDown={logic.handleKeyboardEvent}
                                    onKeyUp={stopKeyPropagation}
                                    size={isTouchMode ? 'default' : 'sm'}
                                    data-feature-part={'TagSearchField'}
                                    className={cn(
                                        'w-full min-w-0',
                                        isTouchMode ? cn('') : '',
                                        undefined,
                                    )}
                                    ref={setSearchElement}
                                    aria-label={'Search or add tags'}
                                />
                                {isMobileFullscreen ||
                                shouldShowFavoritesAddControl ? (
                                    <InputGroupAddon
                                        align="inline-end"
                                        data-feature-part="SearchFieldAction"
                                    >
                                        {shouldShowFavoritesAddControl ? (
                                            <LazyTooltip
                                                render={
                                                    <span className="inline-flex" />
                                                }
                                                content={'Add favourite'}
                                            >
                                                <Button
                                                    size={'icon-sm'}
                                                    onClick={
                                                        logic.openFavoriteAddMenuFromEvent
                                                    }
                                                    variant={'ghost'}
                                                    aria-label={'Add favourite'}
                                                >
                                                    <PlusIcon className="shrink-0" />
                                                </Button>
                                            </LazyTooltip>
                                        ) : null}
                                        {mobileEditAction}
                                    </InputGroupAddon>
                                ) : null}
                            </InputGroup>
                            {shouldShowListModeToggle ? (
                                <div
                                    data-feature-part={'PickerModeToggle'}
                                    className={cn(
                                        'flex w-full mt-2',
                                        undefined,
                                    )}
                                >
                                    <SegmentedControl
                                        size="sm"
                                        aria-label={'Choose tag list'}
                                        className="w-full"
                                    >
                                        {(
                                            [
                                                {
                                                    value: 'lastUsed',
                                                    label: 'Last Used',
                                                    ariaLabel:
                                                        'Show last used tags',
                                                },
                                                {
                                                    value: 'favourites',
                                                    label: 'Favourites',
                                                    ariaLabel:
                                                        'Show favourite tags',
                                                },
                                            ] as const
                                        ).map((option) => (
                                            <SegmentedControlItem
                                                key={option.value}
                                                className="flex-1"
                                                aria-label={option.ariaLabel}
                                                data-checked={
                                                    option.value ===
                                                    state.listMode
                                                        ? ''
                                                        : undefined
                                                }
                                                onClick={() =>
                                                    logic.selectListMode(
                                                        option.value,
                                                    )
                                                }
                                            >
                                                {option.label}
                                            </SegmentedControlItem>
                                        ))}
                                    </SegmentedControl>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                </div>
                {props.scrollsWithContainer === true ? (
                    <div
                        ref={setTagListElement}
                        onDragOver={logic.handleListDragOver}
                        onDrop={logic.handleListDrop}
                        data-feature-part={'TagList'}
                        className="relative flex w-full min-w-0 flex-col"
                    >
                        {tagListContent}
                    </div>
                ) : (
                    <ScrollAreaPrimitive.Root
                        ref={setTagListElement}
                        onDragOver={logic.handleListDragOver}
                        onDrop={logic.handleListDrop}
                        data-feature-part={'TagList'}
                        className={cn(
                            'relative flex size-full min-h-0 min-w-0 flex-1 flex-col',
                            props.displayContext === 'editor' && 'max-h-100',
                            // In a sheet the list takes the touch scrolling.
                            props.fullscreen && 'min-h-0 touch-auto',
                            props.displayContext === 'searchFilters' &&
                                props.noPopout &&
                                'w-full max-w-full flex-auto',
                        )}
                    >
                        <ScrollAreaPrimitive.Viewport
                            data-slot="scroll-area-viewport"
                            onScroll={logic.handleTagListScroll}
                            className="h-full touch-pan-y touch-pinch-zoom overflow-x-hidden! outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                        >
                            <ScrollAreaPrimitive.Content
                                data-slot="scroll-area-content"
                                className="min-w-0!"
                            >
                                {tagListContent}
                            </ScrollAreaPrimitive.Content>
                        </ScrollAreaPrimitive.Viewport>
                        <ScrollBar orientation="vertical" />
                    </ScrollAreaPrimitive.Root>
                )}
            </div>
            {shouldRenderFavoriteAddPopout &&
            state.favoriteAddMode === 'tag' ? (
                <TagPicker
                    key={`favorite-add-${state.favoriteAddMode}-${state.favoriteAddFolderId ?? 'root'}`}
                    {...props}
                    noPopout={false}
                    targetRef={state.favoriteAddPopoutTarget}
                    initialFavoriteAddMode={state.favoriteAddMode}
                    initialFavoriteAddFolderId={state.favoriteAddFolderId}
                    forcedListMode="lastUsed"
                    contentIds={[]}
                    selectedTagIds={[]}
                    onSelect={undefined}
                    initialQuery=""
                    query={undefined}
                    onQueryChange={undefined}
                    hideSearchField={false}
                    edgeToEdgeList={false}
                    scrollsWithContainer={false}
                    onSearchHandleChange={undefined}
                    onFavoriteAddPinnedChange={undefined}
                    autoFocusSearch
                    onEscape={logic.closeFavoriteAddPopout}
                    onFavoriteAddComplete={logic.closeFavoriteAddPopout}
                    onSurfaceElementChange={undefined}
                />
            ) : null}
            {shouldRenderFavoriteAddPopout &&
            state.favoriteAddMode !== 'tag' ? (
                <Popover {...popoverOverlay1.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={state.favoriteAddPopoutTarget ?? undefined}
                        {...popoverOverlay1.positionProps}
                        portalProps={popoverOverlay1.portalProps}
                        {...popoverOverlay1.popupProps}
                        {...popoverOverlay1.focusProps}
                        className="w-70 overflow-hidden"
                    >
                        {state.favoriteAddMode
                            ? renderFavoriteAddPanel(state.favoriteAddMode)
                            : null}
                    </PopoverPopup>
                </Popover>
            ) : null}
            {state.favoriteAddMenuTarget ? (
                <Menu {...menuOverlay1.rootProps} modal={false}>
                    <MenuPopup
                        anchor={state.favoriteAddMenuTarget ?? undefined}
                        {...menuOverlay1.positionProps}
                        portalProps={menuOverlay1.portalProps}
                        {...menuOverlay1.popupProps}
                        {...menuOverlay1.focusProps}
                        {...menuOverlay1.menuPopupProps}
                    >
                        {favoriteAddMenuItems.map((item) => (
                            <MenuItem
                                key={item.id}
                                onClick={() =>
                                    logic.chooseFavoriteAddMenuItem(item.id)
                                }
                            >
                                {item.label}
                            </MenuItem>
                        ))}
                    </MenuPopup>
                </Menu>
            ) : null}
            {rowMenu != null ? (
                <ResponsiveListMenu
                    isOpen
                    items={rowMenuItems}
                    targetRef={state.rowMenuTarget}
                    placement="bottom-end"
                    ariaLabel={rowMenu.menuAriaLabel ?? 'Tag actions'}
                    portalContainer={context.shadowRoot}
                    onClose={logic.closeRowMenu}
                />
            ) : null}
            {state.autoTaggingManagerInitialAddTagId != null ? (
                <Suspense fallback={null}>
                    <AutoTaggingManagerOverlay
                        isOpen
                        initialAddTagId={
                            state.autoTaggingManagerInitialAddTagId
                        }
                        renderTagPicker={TagPicker}
                        onClose={logic.closeAutoTaggingManager}
                    />
                </Suspense>
            ) : null}
            <TagPickerItemConfirmation
                state={state}
                logic={logic}
                documentSurface={context.shadowRoot ? 'injected' : undefined}
            />
        </>
    )

    const popoverOverlay2 = useOverlay({
        kind: 'popover',
        isOpen: !props.noPopout,
        onClose: logic.closePopout,
        targetRef: props.targetRef,
        virtualReference: props.virtualReference,
        onSurfaceElementChange: props.onSurfaceElementChange,
        placement: props.placement,
    })

    if (props.noPopout) {
        return inner
    }

    return (
        <Popover {...popoverOverlay2.rootProps} modal={false}>
            <PopoverPopup
                anchor={props.virtualReference ?? props.targetRef ?? undefined}
                {...popoverOverlay2.positionProps}
                portalProps={popoverOverlay2.portalProps}
                {...popoverOverlay2.popupProps}
                {...popoverOverlay2.focusProps}
                // In an editor the `#` trigger keeps the caret: typing filters the tags and the editor forwards the arrow keys.
                initialFocus={props.displayContext !== 'editor'}
                className="w-70 overflow-hidden"
            >
                {inner}
            </PopoverPopup>
        </Popover>
    )
}

function findResourcePickerRow(
    rows: ResourcePickerRow[],
    rowId: string | undefined,
): ResourcePickerRow | undefined {
    if (rowId == null) {
        return undefined
    }

    for (const row of rows) {
        if (row.rowId === rowId) {
            return row
        }

        const childRow = findResourcePickerRow(row.viewTagRows ?? [], rowId)
        if (childRow != null) {
            return childRow
        }
    }

    return undefined
}

function getSearchPlaceholder(params: {
    searchPlaceholder?: string
    shouldShowListModeToggle: boolean
    shouldShowViewMode: boolean
    isReadOnly: boolean
    favoriteAddMode?: 'tag' | 'view'
}): string {
    if (params.favoriteAddMode === 'tag') {
        return 'Search tags'
    }

    if (params.searchPlaceholder) {
        return params.searchPlaceholder
    }

    if (params.shouldShowListModeToggle) {
        return 'Search favourites'
    }

    if (params.shouldShowViewMode) {
        return params.isReadOnly
            ? 'Search tags and views...'
            : 'Search and add tags or views...'
    }

    return params.isReadOnly ? 'Search tags...' : 'Search or add tags'
}

function SharedTagOwnerAvatar(props: { view?: ViewListItem; userId: string }) {
    const context = useUIContext()
    const avatarUrl = getMemexUserAvatarUrl(
        props.userId,
        context.services.runtimeConfig,
    )
    const { resolvedSrc } = useResolvedImageCandidate(avatarUrl, {
        maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
    })
    const globalState = useLogicState(context.globalLogic)
    const publicUserProfilesById = globalState.publicUserProfilesById
    const ownerProfile =
        props.view?.ownerProfile?.userId === props.userId
            ? props.view.ownerProfile
            : null
    const profileCache = ownerProfile
        ? {
              ...publicUserProfilesById,
              [props.userId]: ownerProfile,
          }
        : publicUserProfilesById
    const title = props.view
        ? `Shared through ${props.view.title}`
        : 'Shared tag owner'

    return (
        <UserProfileIdentity
            userId={props.userId}
            cache={profileCache}
            requestProfile={(userId) =>
                context.globalLogic.loadPublicUserProfileById(userId)
            }
            fallbackName={ownerProfile?.name ?? 'Shared tag owner'}
            avatarSrc={resolvedSrc}
            useDefaultAvatarSrc={false}
            componentsToShow={['avatar']}
            enablePopup={true}
            renderProfileCard={(profile) => (
                <ProfileCard
                    {...profile}
                    SourceIcon={context.uiCapabilities.icons.SourceIcon}
                />
            )}
            title={title}
            data-feature-part={'SharedTagOwnerIdentity'}
            className="flex-none"
        />
    )
}

function ViewWriterAvatar(props: { grant: SharedResourceGrantListItem }) {
    const context = useUIContext()
    const label =
        props.grant.profile?.name?.trim() ||
        props.grant.name?.trim() ||
        'Shared user'
    const avatarUrl = getMemexUserAvatarUrl(
        props.grant.userId,
        context.services.runtimeConfig,
    )
    const { resolvedSrc } = useResolvedImageCandidate(avatarUrl)

    return (
        <Avatar
            title={`${label} (write access)`}
            name={label}
            avatarSrc={resolvedSrc}
            data-feature-part={'ViewWriterAvatarFrame'}
            className={cn('w-5 h-5 -ml-2', undefined)}
        />
    )
}

export function TagPickerItemConfirmation({
    state,
    logic,
    documentSurface,
}: {
    state: Pick<
        TagPickerLogicState,
        | 'pendingDeleteItem'
        | 'deletePendingItemState'
        | 'deletePendingItemError'
    >
    logic: Pick<
        TagPickerLogic,
        'cancelPendingDeleteItem' | 'confirmPendingDeleteItem'
    >
    documentSurface?: 'owned' | 'injected'
}) {
    const item = state.pendingDeleteItem
    const isDeleting = state.deletePendingItemState === 'running'

    // Effect: document "keydown" listener that confirms the pending delete on Enter while the dialog is open.
    useEffect(() => {
        if (!item || isDeleting) {
            return
        }

        const handlePendingDeleteKeyDown = (event: KeyboardEvent) => {
            if (
                event.key !== 'Enter' ||
                event.defaultPrevented ||
                event.repeat ||
                (event.target instanceof Element &&
                    event.target.closest('button, a, input, select, textarea'))
            ) {
                return
            }

            event.preventDefault()
            void logic.confirmPendingDeleteItem()
        }

        document.addEventListener('keydown', handlePendingDeleteKeyDown)
        return () =>
            document.removeEventListener('keydown', handlePendingDeleteKeyDown)
    }, [item, isDeleting, logic])

    if (!item) {
        return null
    }

    const itemLabel = item.type === 'tag' ? 'tag' : 'folder'
    const isRemoval = item.folderId != null
    const itemTitle = isRemoval
        ? 'Remove from folder'
        : item.type === 'tag'
          ? 'Delete tag'
          : 'Delete folder'
    return (
        <ConfirmationDialogView
            open
            title={itemTitle}
            description={`${isRemoval ? 'Remove' : 'Delete'} ${itemLabel} "${item.name}"${
                isRemoval
                    ? ' from this folder? The item will be kept in your library.'
                    : '? This action is irreversible.'
            }`}
            confirmLabel={isRemoval ? 'Remove' : 'Delete'}
            pending={isDeleting}
            pendingLabel={isRemoval ? 'Removing...' : 'Deleting...'}
            onConfirm={() => {
                void logic.confirmPendingDeleteItem()
            }}
            onCancel={logic.cancelPendingDeleteItem}
            documentSurface={documentSurface}
        >
            {state.deletePendingItemError && (
                <Alert variant="error">
                    <AlertDescription>
                        {state.deletePendingItemError}
                    </AlertDescription>
                </Alert>
            )}
        </ConfirmationDialogView>
    )
}
