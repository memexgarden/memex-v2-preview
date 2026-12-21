import { cn } from '@/features/core/ui/coss/lib/utils'
import { cva } from 'class-variance-authority'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { useId, type ReactNode } from 'react'

import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { ResourceRowMenuAction } from '@/features/core/ui/components/resource-row'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    collectPositiveViewExpressionTagIds,
    type ViewListItem,
} from '@app/common/features/views/types'
import {
    ResourcePickerList,
    rowMatchesQuery,
    type ResourcePickerRow,
} from '@/features/resource-picker/ui'
import type { ExtDependencies } from '@/types'
import { ViewOptionsListLogic } from './view-options-list-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    BotIcon,
    ChevronDownIcon,
    ChevronUpIcon,
    PlusIcon,
    Share2Icon,
    SquarePenIcon,
    XIcon,
} from '@/features/icons'

type ViewOptionsListBaseProps = {
    views: ViewListItem[]
    selectedViewId?: string
    selectedContentScope?: 'library' | 'all'
    ariaLabel?: string
    showSearch?: boolean
    searchPlacement?: 'top' | 'afterContentScope'
    autoFocusSearch?: boolean
    /** Search text owned by a consumer with its own search field; with `onQueryChange` it replaces the list's own text. */
    query?: string
    onQueryChange?: (query: string) => void
    searchPlaceholder?: string
    emptyMessage?: string
    showEmptyMessage?: boolean
    emptyStateVariant?: 'centered'
    touchMode?: boolean
    includeMyLibraryOption?: boolean
    includeAllContentOption?: boolean
    showSelectedViewsDisclosure?: boolean
    selectedViews?: ViewListItem[]
    selectedViewsExpanded?: boolean
    onToggleSelectedViewsExpanded?: () => void
    onClearSelectedViews?: () => void
    contentScopeFooter?: ReactNode
    imageResolverBgModules?: ExtDependencies['bgModules']
    tagEntities?: TagEntity[]
    selectedTagIds?: string[]
    /** The view the arrow keys reached in the owner's search field. */
    highlightedViewId?: string
    rowElementIdPrefix?: string
    isViewActive?: (view: ViewListItem) => boolean
    canShareViews?: boolean
    onShareView?: (view: ViewListItem) => void
    onAddViewToAIChat?: (view: ViewListItem) => void
    onEditView?: (view: ViewListItem) => void
    onSelectTagId?: (tagId: string) => void | Promise<void>
    onCreateView?: () => void
    onDropSearchResultOnView?: (params: {
        contentId: string
        view: ViewListItem
        tagIds: string[]
    }) => void | Promise<void>
    onDropSearchResultOnTag?: (params: {
        contentId: string
        tagId: string
        tagName: string
    }) => void | Promise<void>
}
type ViewOptionsListActionProps =
    | {
          context: 'filterSidebar'
          onSelectView: (viewId?: string) => void | Promise<void>
          onSelectContentScope?: (
              scope: 'library' | 'all',
          ) => void | Promise<void>
      }
    | {
          context: 'favoriteAdd'
          onAddViewToFavorites: (view: ViewListItem) => void | Promise<void>
      }
export type ViewOptionsListProps = ViewOptionsListBaseProps &
    ViewOptionsListActionProps
function isMineView(view: ViewListItem): boolean {
    return view.accessRole === 'owner'
}
function getWriteAccessGrants(view: ViewListItem) {
    return view.sharing?.grants.filter((grant) => grant.role === 'writer') ?? []
}
const viewOptionsListDeps = {}

export function ViewOptionsList(props: ViewOptionsListProps) {
    const listId = useId()
    const rowElementIdPrefix = props.rowElementIdPrefix ?? listId
    const { logic, state } = useLogic({
        LogicClass: ViewOptionsListLogic,
        deps: viewOptionsListDeps,
        inputs: props,
    })
    const selectedViews = props.selectedViews ?? []
    const selectedTagIdSet = new Set(props.selectedTagIds ?? [])
    const tagEntityById = new Map(
        (props.tagEntities ?? []).map((tag) => [tag.id, tag] as const),
    )
    const query = props.query ?? state.query
    const setQuery = props.onQueryChange ?? logic.setQuery
    const isSearching = query.trim().length > 0
    const showContentScopeRows =
        props.includeAllContentOption !== false && !isSearching
    const showSelectedViewsDisclosure =
        props.showSelectedViewsDisclosure !== false &&
        selectedViews.length > 0 &&
        !isSearching
    const contentRows: ResourcePickerRow[] = [
        ...(showContentScopeRows && props.includeMyLibraryOption
            ? [
                  {
                      id: 'my-library',
                      rowId: 'my-library',
                      type: 'content-scope' as const,
                      title: 'My Library',
                      pinned: true,
                      selected:
                          props.selectedViewId == null &&
                          props.selectedContentScope === 'library',
                      active:
                          props.selectedViewId == null &&
                          props.selectedContentScope === 'library',
                  },
              ]
            : []),
        ...(showContentScopeRows
            ? [
                  {
                      id: 'all-content',
                      rowId: 'all-content',
                      type: 'content-scope' as const,
                      title: 'All content',
                      pinned: true,
                      selected:
                          props.selectedViewId == null &&
                          props.selectedContentScope === 'all',
                      active:
                          props.selectedViewId == null &&
                          props.selectedContentScope === 'all',
                  },
              ]
            : []),
        ...(showSelectedViewsDisclosure
            ? [
                  {
                      id: 'selected-views',
                      rowId: 'selected-views',
                      type: 'content-scope' as const,
                      title: 'Selected',
                      pinned: true,
                      expanded: props.selectedViewsExpanded === true,
                      leadingIcon:
                          props.selectedViewsExpanded === true ? (
                              <ChevronUpIcon size="14px" className="shrink-0" />
                          ) : (
                              <ChevronDownIcon
                                  size="14px"
                                  className="shrink-0"
                              />
                          ),
                      trailingContent: props.onClearSelectedViews ? (
                          <LazyTooltip
                              render={
                                  <ButtonComponent
                                      aria-label={'Clear selected Views'}
                                      onClick={(event) => {
                                          event.stopPropagation()
                                          props.onClearSelectedViews?.()
                                      }}
                                      size={'xs'}
                                      className={cn(
                                          'relative min-w-5',
                                          undefined,
                                      )}
                                      variant={'outline'}
                                  >
                                      <span
                                          className={cn(
                                              '',
                                              'inline-flex items-center justify-center min-w-2.5',
                                              undefined,
                                          )}
                                      >
                                          {selectedViews.length}
                                      </span>
                                      <XIcon
                                          size={'10px'}
                                          className={cn(
                                              'shrink-0',
                                              cn('inline-flex', undefined),
                                          )}
                                      />
                                  </ButtonComponent>
                              }
                              side="bottom"
                              align="center"
                              sideOffset={4}
                              content={'Clear Selection'}
                          />
                      ) : (
                          <div>{selectedViews.length}</div>
                      ),
                  },
              ]
            : []),
    ]
    const selectedViewRows =
        showSelectedViewsDisclosure && props.selectedViewsExpanded === true
            ? selectedViews.map((view) =>
                  viewToRow(view, {
                      props,
                      selectedTagIdSet,
                      tagEntityById,
                      rowPrefix: 'selected',
                      expandedViewRowIds: state.expandedViewRowIds,
                      dropTargetRowId: state.dropTargetRowId,
                      dropPosition: state.dropPosition,
                      dropDepth: state.dropDepth,
                  }),
              )
            : []
    const contentAndSelectedRows = [...contentRows, ...selectedViewRows]
    const viewRows = props.views.map((view) =>
        viewToRow(view, {
            props,
            selectedTagIdSet,
            tagEntityById,
            rowPrefix: 'view',
            rowElementIdPrefix,
            expandedViewRowIds: state.expandedViewRowIds,
            dropTargetRowId: state.dropTargetRowId,
            dropPosition: state.dropPosition,
            dropDepth: state.dropDepth,
        }),
    )
    const shouldShowControlsAfterContentScope =
        (props.searchPlacement === 'afterContentScope' &&
            props.showSearch === true) ||
        props.contentScopeFooter != null

    return (
        <div
            className={cn(
                'flex flex-col gap-2',
                viewSearchListContainerVariants({
                    centerEmptyList:
                        props.emptyStateVariant === 'centered' &&
                        viewRows.length === 0,
                }),
                undefined,
            )}
        >
            {props.searchPlacement === 'top' && props.showSearch === true ? (
                <ResourcePickerList
                    rows={[]}
                    mode={
                        props.context === 'favoriteAdd'
                            ? 'favorite-add'
                            : 'filter'
                    }
                    showSearch={props.showSearch}
                    autoFocusSearch={props.autoFocusSearch}
                    searchPlaceholder={
                        props.searchPlaceholder ?? 'Search Views'
                    }
                    query={query}
                    onQueryChange={setQuery}
                    rowsHidden
                    emptyMessage=""
                    touchMode={props.touchMode}
                />
            ) : null}
            {contentAndSelectedRows.length > 0 ? (
                <ResourcePickerList
                    rows={contentAndSelectedRows}
                    mode={
                        props.context === 'favoriteAdd'
                            ? 'favorite-add'
                            : 'filter'
                    }
                    ariaLabel={props.ariaLabel ?? 'Views'}
                    variant={
                        props.context === 'filterSidebar'
                            ? 'filterSidebar'
                            : 'default'
                    }
                    filterRows={false}
                    touchMode={props.touchMode}
                    imageResolverBgModules={props.imageResolverBgModules}
                    onSelectRow={logic.selectRow}
                    onToggleRowExpansion={logic.toggleRowExpansion}
                    onMenuAction={logic.runMenuAction}
                    folderMemberDragEnabled
                    searchResultDropEnabled={
                        props.onDropSearchResultOnView != null ||
                        props.onDropSearchResultOnTag != null
                    }
                    onRowDragStart={logic.startRowDrag}
                    onRowDragOver={logic.dragOverRow}
                    onRowDragLeave={logic.dragLeaveRow}
                    onRowDrop={logic.dropOnRow}
                />
            ) : null}
            {shouldShowControlsAfterContentScope ? (
                <div className={cn('flex flex-col gap-2 pt-2', undefined)}>
                    {props.searchPlacement === 'afterContentScope' &&
                    props.showSearch === true ? (
                        <ResourcePickerList
                            rows={[]}
                            mode={
                                props.context === 'favoriteAdd'
                                    ? 'favorite-add'
                                    : 'filter'
                            }
                            showSearch={props.showSearch}
                            autoFocusSearch={props.autoFocusSearch}
                            searchPlaceholder={
                                props.searchPlaceholder ?? 'Search Views'
                            }
                            query={query}
                            onQueryChange={setQuery}
                            rowsHidden
                            emptyMessage=""
                            touchMode={props.touchMode}
                        />
                    ) : null}
                    {props.contentScopeFooter}
                </div>
            ) : null}
            <ResourcePickerList
                rows={viewRows}
                mode={
                    props.context === 'favoriteAdd' ? 'favorite-add' : 'filter'
                }
                ariaLabel={props.ariaLabel ?? 'Views'}
                // Views with an emoji show it in the icon slot, so every title starts in one line.
                reserveIconSlot={props.views.some(
                    (view) => (view.favicon?.trim() ?? '') !== '',
                )}
                variant={
                    props.context === 'filterSidebar'
                        ? 'filterSidebar'
                        : 'default'
                }
                showSearch={props.searchPlacement == null && props.showSearch}
                autoFocusSearch={props.autoFocusSearch}
                searchPlaceholder={props.searchPlaceholder ?? 'Search Views'}
                query={query}
                onQueryChange={setQuery}
                emptyMessage={
                    props.showEmptyMessage === false
                        ? ''
                        : (props.emptyMessage ?? 'No Views found')
                }
                emptyContent={
                    props.showEmptyMessage === false ||
                    props.onCreateView == null ? undefined : (
                        <ButtonComponent
                            size="xs"
                            onClick={props.onCreateView}
                            variant={'outline'}
                        >
                            <PlusIcon className="shrink-0" />
                            {'Add your first View'}
                        </ButtonComponent>
                    )
                }
                touchMode={props.touchMode}
                imageResolverBgModules={props.imageResolverBgModules}
                folderMemberDragEnabled
                searchResultDropEnabled={
                    props.onDropSearchResultOnView != null ||
                    props.onDropSearchResultOnTag != null
                }
                onSelectRow={logic.selectRow}
                onToggleRowExpansion={logic.toggleRowExpansion}
                onMenuAction={logic.runMenuAction}
                onRowDragStart={logic.startRowDrag}
                onRowDragOver={logic.dragOverRow}
                onRowDragLeave={logic.dragLeaveRow}
                onRowDrop={logic.dropOnRow}
                filterRows
            />
        </div>
    )
}
function getVisibleViewTagIds(
    view: ViewListItem,
    tagEntityById: Map<string, TagEntity>,
): string[] {
    return collectPositiveViewExpressionTagIds(view.scope.expression).filter(
        (tagId) => tagEntityById.get(tagId)?.hidden !== true,
    )
}
function getViewSearchText(
    view: ViewListItem,
    tagEntityById: Map<string, TagEntity>,
): string {
    return [
        view.title,
        view.description,
        view.favicon,
        ...getVisibleViewTagIds(view, tagEntityById).map(
            (tagId) => tagEntityById.get(tagId)?.name ?? tagId,
        ),
    ]
        .filter((value): value is string => value != null)
        .join(' ')
}
/** The `id` of a view's row, for a search field's `aria-activedescendant`. */
export function getViewRowElementId(prefix: string, viewId: string): string {
    return `${prefix}-view-options-row-${viewId}`
}
/** The views the list shows for a search text, in order: the same match its rows use. */
export function getViewsMatchingQuery(
    views: ViewListItem[],
    query: string,
    tagEntities: TagEntity[] | undefined,
): ViewListItem[] {
    const tagEntityById = new Map(
        (tagEntities ?? []).map((tag) => [tag.id, tag] as const),
    )
    return views.filter((view) =>
        rowMatchesQuery(
            {
                id: view.id,
                rowId: view.id,
                type: 'view',
                title: view.title,
                searchText: getViewSearchText(view, tagEntityById),
                view,
            },
            query,
        ),
    )
}
function viewToRow(
    view: ViewListItem,
    params: {
        props: ViewOptionsListProps
        selectedTagIdSet: Set<string>
        tagEntityById: Map<string, TagEntity>
        rowPrefix: string
        rowElementIdPrefix?: string
        expandedViewRowIds: Record<string, boolean>
        dropTargetRowId?: string
        dropPosition?: 'inside'
        dropDepth?: number
    },
): ResourcePickerRow {
    const rowId = `${params.rowPrefix}-${view.id}`
    const isActive =
        params.props.context === 'favoriteAdd'
            ? false
            : (params.props.isViewActive?.(view) ??
              view.id === params.props.selectedViewId)
    const menuActions: ResourceRowMenuAction[] = []
    const isOwnView = isMineView(view)
    if (
        isOwnView &&
        params.props.canShareViews === true &&
        params.props.onShareView
    ) {
        menuActions.push({ id: 'share', label: 'Share', icon: Share2Icon })
    }
    if (params.props.onAddViewToAIChat) {
        menuActions.push({
            id: 'add-to-ai',
            label: 'Add to Ask',
            icon: BotIcon,
        })
    }
    if (isOwnView && params.props.onEditView) {
        menuActions.push({ id: 'edit', label: 'Edit', icon: SquarePenIcon })
    }
    const visibleViewTagIds = getVisibleViewTagIds(view, params.tagEntityById)

    return {
        id: view.id,
        rowId,
        type: 'view',
        title: view.title,
        searchText: getViewSearchText(view, params.tagEntityById),
        // A selected row shows the checkbox, as every resource row does; the background stays free for hover and keyboard highlight.
        selected: isActive,
        highlighted: view.id === params.props.highlightedViewId,
        // The search field points to the highlighted row in the main list.
        elementId:
            params.rowElementIdPrefix != null &&
            view.id === params.props.highlightedViewId
                ? getViewRowElementId(params.rowElementIdPrefix, view.id)
                : undefined,
        expanded: params.expandedViewRowIds[rowId] === true,
        dropTarget: params.dropTargetRowId === rowId,
        dropPosition:
            params.dropTargetRowId === rowId ? params.dropPosition : undefined,
        dropDepth: params.dropDepth,
        allowDrag: true,
        view,
        writerGrants: getWriteAccessGrants(view),
        hideTrailingOnHover: menuActions.length > 0,
        menuActions,
        menuAriaLabel: `View actions for ${view.title}`,
        viewTagRows: visibleViewTagIds.map((tagId, index) => {
            const tag = params.tagEntityById.get(tagId)
            const tagRowId = `${params.rowPrefix}-${view.id}-tag-${tagId}-${index}`
            return {
                id: tagId,
                rowId: tagRowId,
                type: 'tag' as const,
                title: tag?.name ?? tagId,
                selected: params.selectedTagIdSet.has(tagId),
                depth: 1,
                dropTarget: params.dropTargetRowId === tagRowId,
                dropPosition:
                    params.dropTargetRowId === tagRowId
                        ? params.dropPosition
                        : undefined,
                dropDepth: params.dropDepth,
                tag,
                dataAttributes: {
                    'data-view-expanded-tag-row-id': tagRowId,
                },
            }
        }),
    }
}
const viewSearchListContainerVariants = cva('', {
    variants: {
        centerEmptyList: {
            true: 'items-center',
            false: 'items-stretch',
        },
    },
})
