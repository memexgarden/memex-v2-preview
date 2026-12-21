import {
    Fragment,
    useLayoutEffect,
    useRef,
    type ChangeEvent,
    type DragEvent,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactNode,
} from 'react'
import {
    defaultRangeExtractor,
    useVirtualizer,
    type Range,
} from '@tanstack/react-virtual'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Empty } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import {
    Tree,
    TreeItemExpander,
} from '@/features/core/ui/project-registry/tree/tree'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    ResourceRow,
    type ResourceRowMenuAction,
} from '@/features/core/ui/components/resource-row'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import type { ExtDependencies } from '@/types'
import { ResourcePickerListLogic } from './resource-picker-list-logic'
import type { ResourcePickerRowIdentity } from './row-identity'
import type { ResourcePickerRowListProps } from './row-list-props'
import type { ResourcePickerRow } from '../types'
export type { ResourcePickerRow, ResourcePickerRowType } from '../types'
import {
    measureShownRow,
    observeScrollElementOffset,
    observeScrollElementRect,
} from './virtual-scroll-observers'
import { ViewWriterAvatar } from './resource-row-images'
import {
    DotIcon,
    EllipsisIcon,
    EyeIcon,
    GripVerticalIcon,
    PlusIcon,
    SearchIcon,
} from '@/features/icons'

const RESOURCE_PICKER_ROW_ESTIMATE_PX = 40
const RESOURCE_PICKER_VIRTUAL_OVERSCAN = 8

export type ResourcePickerMode =
    | 'filter'
    | 'favorite-add'
    | 'content-add'
    | 'readonly'
export interface ResourcePickerSwitcherConfig {
    content: ReactNode
}
export interface ResourcePickerListProps {
    rows: ResourcePickerRow[]
    /**
     * Completes a row (menu actions, row content) just before it renders, so
     * a long list builds them only for the rows on screen. `rows` then holds
     * what keys, places, filters and pins a row.
     */
    resolveRow?: (row: ResourcePickerRow) => ResourcePickerRow
    mode: ResourcePickerMode
    ariaLabel?: string
    showSearch?: boolean
    searchPlaceholder?: string
    searchAction?: ReactNode
    autoFocusSearch?: boolean
    query?: string
    onQueryChange?: (query: string) => void
    filterRows?: boolean
    visibleRowLimit?: number
    rowsHidden?: boolean
    variant?: 'default' | 'filterSidebar'
    /** Every row keeps a 16 px icon slot, so titles start in one line. Set it for a list whose rows have icons. A view's emoji then moves into the slot. */
    reserveIconSlot?: boolean
    touchMode?: boolean
    emptyMessage?: string
    emptyContent?: ReactNode
    emptyStateVariant?: 'default' | 'centered'
    imageResolverBgModules?: ExtDependencies['bgModules']
    internalReorderEnabled?: boolean
    folderMemberDragEnabled?: boolean
    searchResultDropEnabled?: boolean
    folderMemberDropEnabled?: boolean
    switcher?: ResourcePickerSwitcherConfig
    onSelectRow?: (
        row: ResourcePickerRow,
        event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>,
    ) => void | Promise<void>
    onToggleRowExpansion?: (row: ResourcePickerRow) => void
    onMenuAction?: (
        row: ResourcePickerRow,
        action: ResourceRowMenuAction,
    ) => void
    onMenuOpen?: (row: ResourcePickerRow, target: HTMLElement) => void
    /** Row whose caller-owned menu (`onMenuOpen`) is open. */
    openMenuRowId?: string
    onAddFolderChild?: (row: ResourcePickerRow, target: HTMLElement) => void
    onReorderHandlePointerDown?: (
        row: ResourcePickerRow,
        event: PointerEvent<HTMLButtonElement>,
    ) => void
    onRowMouseEnter?: (row: ResourcePickerRow) => void
    onRowMouseLeave?: (row: ResourcePickerRow) => void
    onRowDragStart?: (row: ResourcePickerRow, event: DragEvent) => void
    onRowDragOver?: (row: ResourcePickerRow, event: DragEvent) => void
    onRowDragLeave?: (row: ResourcePickerRow, event: DragEvent) => void
    onRowDrop?: (row: ResourcePickerRow, event: DragEvent) => void
    onRowDragEnd?: (row: ResourcePickerRow, event: DragEvent) => void
}
export function ResourcePickerList(props: ResourcePickerListProps) {
    const { bgModules } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: ResourcePickerListLogic,
        deps: {
            storage: {},
            services: {},
            api: {},
            errorHandling: bgModules.errorHandling,
        },
        inputs: props,
    })
    const rowsRef = useRef<HTMLDivElement>(null)
    const rowsHidden = props.rowsHidden === true
    // Effect: hands the rows element to the Logic's scroll and resize observers while the rows are shown.
    useLayoutEffect(() => {
        logic.setRowsElement(rowsHidden ? null : rowsRef.current)
        return () => logic.setRowsElement(null)
    }, [logic, rowsHidden])
    // Effect: measures the rows' offset in the scroll container after every commit, before paint, for the virtualizer.
    useLayoutEffect(() => {
        logic.measureScrollMargin()
    })
    const query = props.query ?? state.query
    const visibleRows = getVisibleRows(props.rows, query, props)
    const { selectRow, runMenuAction, openMenu, addFolderChild } = logic
    const { startReorder, enterRow, leaveRow, dragStartRow } = logic
    const { dragOverRow, dragLeaveRow, dropOnRow, dragEndRow } = logic
    // Values and forwarding callbacks: one object while only callbacks change.
    const rowListProps: ResourcePickerRowListProps = {
        mode: props.mode,
        variant: props.variant,
        reserveIconSlot: props.reserveIconSlot,
        openMenuRowId: props.openMenuRowId,
        touchMode: props.touchMode,
        imageResolverBgModules: props.imageResolverBgModules,
        internalReorderEnabled: props.internalReorderEnabled,
        folderMemberDragEnabled: props.folderMemberDragEnabled,
        searchResultDropEnabled: props.searchResultDropEnabled,
        folderMemberDropEnabled: props.folderMemberDropEnabled,
        onSelectRow: props.onSelectRow != null ? selectRow : undefined,
        onMenuAction: props.onMenuAction != null ? runMenuAction : undefined,
        onMenuOpen: props.onMenuOpen != null ? openMenu : undefined,
        onAddFolderChild:
            props.onAddFolderChild != null ? addFolderChild : undefined,
        onReorderHandlePointerDown:
            props.onReorderHandlePointerDown != null ? startReorder : undefined,
        onRowMouseEnter: props.onRowMouseEnter != null ? enterRow : undefined,
        onRowMouseLeave: props.onRowMouseLeave != null ? leaveRow : undefined,
        onRowDragStart: props.onRowDragStart != null ? dragStartRow : undefined,
        onRowDragOver: props.onRowDragOver != null ? dragOverRow : undefined,
        onRowDragLeave: props.onRowDragLeave != null ? dragLeaveRow : undefined,
        onRowDrop: props.onRowDrop != null ? dropOnRow : undefined,
        onRowDragEnd: props.onRowDragEnd != null ? dragEndRow : undefined,
    }
    return (
        <div
            data-feature-part="ResourcePickerRoot"
            {...{}}
            className={cn('flex flex-col gap-2 min-w-0', undefined)}
        >
            {props.switcher ? (
                <div
                    data-feature-part="ResourcePickerSwitcher"
                    {...{}}
                    className={cn('min-w-0', undefined)}
                >
                    {props.switcher.content}
                </div>
            ) : null}
            {props.showSearch ? (
                <div
                    data-feature-part="SearchFieldSlot"
                    {...{}}
                    className={cn('relative w-full min-w-0', undefined)}
                >
                    <InputGroup>
                        <InputGroupAddon>
                            <SearchIcon size="16px" className="shrink-0" />
                        </InputGroupAddon>
                        <InputGroupInput
                            data-feature-part="ResourcePickerSearchField"
                            {...{
                                value: query,
                                placeholder:
                                    props.searchPlaceholder ?? 'Search',
                                onChange: (
                                    event: ChangeEvent<HTMLInputElement>,
                                ) => logic.setQuery(event.target.value),
                                size: 'sm',
                                autoFocus: props.autoFocusSearch,
                            }}
                            className="w-full min-w-0"
                        />
                        {props.searchAction != null ? (
                            <InputGroupAddon
                                align="inline-end"
                                data-feature-part="SearchFieldAction"
                            >
                                {props.searchAction}
                            </InputGroupAddon>
                        ) : null}
                    </InputGroup>
                </div>
            ) : null}
            {props.rowsHidden === true ? null : (
                <Tree
                    data-feature-part="ResourcePickerRows"
                    ref={rowsRef}
                    aria-label={props.ariaLabel}
                >
                    {visibleRows.length === 0 ? null : state.scrollElement ==
                      null ? (
                        <div
                            aria-hidden="true"
                            style={{
                                height:
                                    visibleRows.length *
                                    RESOURCE_PICKER_ROW_ESTIMATE_PX,
                            }}
                        />
                    ) : (
                        <ResourcePickerVirtualRows
                            scrollElement={state.scrollElement}
                            rows={visibleRows}
                            scrollMargin={state.scrollMargin}
                            listProps={rowListProps}
                            resolveRow={props.resolveRow}
                            rowIdentity={logic.rowIdentity}
                            logic={logic}
                            expandedRowIds={state.expandedRowIds}
                        />
                    )}
                    {visibleRows.length === 0 ? (
                        <Empty
                            data-feature-part="ResourcePickerEmptyText"
                            {...{
                                size: 'compact',
                            }}
                            className={cn(undefined)}
                            style={{
                                alignItems: (({ partVariant }) =>
                                    (props.emptyStateVariant ?? 'default') ===
                                    'centered'
                                        ? 'center'
                                        : 'flex-start')({
                                    partVariant:
                                        props.emptyStateVariant ?? 'default',
                                    size: 'compact',
                                }),
                                textAlign: (({ partVariant }) =>
                                    (props.emptyStateVariant ?? 'default') ===
                                    'centered'
                                        ? 'center'
                                        : 'left')({
                                    partVariant:
                                        props.emptyStateVariant ?? 'default',
                                    size: 'compact',
                                }),
                            }}
                        >
                            {props.emptyContent ??
                                props.emptyMessage ??
                                'No items found'}
                        </Empty>
                    ) : null}
                </Tree>
            )}
        </div>
    )
}
/** Whether the list shows a row for a search text, when it filters its rows. */
export function rowMatchesQuery(
    row: ResourcePickerRow,
    query: string,
): boolean {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) {
        return true
    }
    return [
        row.title,
        row.subtitle,
        row.searchText,
        row.view?.description,
        ...(row.viewTagRows ?? []).map((tagRow) => tagRow.title),
    ]
        .filter((value): value is string => typeof value === 'string')
        .some((value) => value.toLowerCase().includes(normalizedQuery))
}
function getVisibleRows(
    rows: ResourcePickerRow[],
    query: string,
    props: ResourcePickerListProps,
): ResourcePickerRow[] {
    if (props.filterRows === false) {
        return rows
    }
    const filteredRows = rows.filter((row) => rowMatchesQuery(row, query))
    if (!query.trim() && props.visibleRowLimit != null) {
        const pinnedRows = filteredRows.filter((row) => row.pinned === true)
        const limitedRows = filteredRows
            .filter((row) => row.pinned !== true)
            .slice(0, props.visibleRowLimit)
        return [...pinnedRows, ...limitedRows]
    }
    return filteredRows
}
// Owns the virtualizer, which React Compiler does not compile ("incompatible
// library"). Keep it to computing virtual items; rows render in the compiled
// ResourcePickerVirtualRow.
function ResourcePickerVirtualRows(props: {
    scrollElement: Element
    rows: ResourcePickerRow[]
    scrollMargin: number
    listProps: ResourcePickerRowListProps
    resolveRow: ResourcePickerListProps['resolveRow']
    rowIdentity: ResourcePickerRowIdentity
    logic: ResourcePickerListLogic
    expandedRowIds: Record<string, boolean>
}) {
    const { rows, scrollElement, scrollMargin } = props
    // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual's useVirtualizer is isolated in this thin wrapper; rows render in compiled ResourcePickerVirtualRow.
    const virtualizer = useVirtualizer<Element, HTMLDivElement>({
        count: rows.length,
        getScrollElement: () => scrollElement,
        initialOffset: () => scrollElement.scrollTop,
        observeElementRect: observeScrollElementRect,
        observeElementOffset: observeScrollElementOffset,
        measureElement: measureShownRow,
        getItemKey: (index) => rows[index]?.rowId ?? index,
        estimateSize: () => RESOURCE_PICKER_ROW_ESTIMATE_PX,
        overscan: RESOURCE_PICKER_VIRTUAL_OVERSCAN,
        scrollMargin,
        rangeExtractor: (range) => getRenderedRowIndexes(range, rows),
        // Row measurements apply in the next frame, not inside the observer
        // callback, as in the search results list.
        useAnimationFrameWithResizeObserver: true,
    })
    const nodes: ReactNode[] = []
    let renderedEnd = 0
    for (const virtualItem of virtualizer.getVirtualItems()) {
        const listRow = rows[virtualItem.index]
        if (listRow == null) {
            continue
        }
        // Reuse the row object when its data has the same values.
        const row = props.rowIdentity.keep(
            props.resolveRow?.(listRow) ?? listRow,
        )
        const start = virtualItem.start - scrollMargin
        if (start > renderedEnd) {
            nodes.push(
                <div
                    key={`spacer-before:${row.rowId}`}
                    aria-hidden="true"
                    style={{ height: start - renderedEnd }}
                />,
            )
        }
        nodes.push(
            <ResourcePickerVirtualRow
                key={row.rowId}
                index={virtualItem.index}
                row={row}
                measureElement={virtualizer.measureElement}
                listProps={props.listProps}
                logic={props.logic}
                expandedRowIds={props.expandedRowIds}
            />,
        )
        renderedEnd = virtualItem.end - scrollMargin
    }
    const totalSize = virtualizer.getTotalSize()
    if (totalSize > renderedEnd) {
        nodes.push(
            <div
                key="spacer-end"
                aria-hidden="true"
                style={{ height: totalSize - renderedEnd }}
            />,
        )
    }
    return <>{nodes}</>
}
/**
 * Keep rows with custom content mounted outside the viewport. Also keep
 * active, highlighted, and dragged rows, and drop targets.
 */
function isPinnedRow(row: ResourcePickerRow): boolean {
    return (
        row.customContent != null ||
        row.active === true ||
        row.highlighted === true ||
        row.dragging === true ||
        row.dropTarget === true
    )
}
function getRenderedRowIndexes(
    range: Range,
    rows: ResourcePickerRow[],
): number[] {
    const rangeIndexes = defaultRangeExtractor(range)
    const firstIndex = rangeIndexes[0] ?? 0
    const lastIndex = rangeIndexes[rangeIndexes.length - 1] ?? -1
    const pinnedIndexes: number[] = []
    rows.forEach((row, index) => {
        if ((index < firstIndex || index > lastIndex) && isPinnedRow(row)) {
            pinnedIndexes.push(index)
        }
    })
    if (pinnedIndexes.length === 0) {
        return rangeIndexes
    }
    return [...rangeIndexes, ...pinnedIndexes].sort((a, b) => a - b)
}
function ResourcePickerVirtualRow(props: {
    index: number
    row: ResourcePickerRow
    measureElement: (element: HTMLDivElement | null) => void
    listProps: ResourcePickerRowListProps
    logic: ResourcePickerListLogic
    expandedRowIds: Record<string, boolean>
}) {
    const rowRef = useRef<HTMLDivElement>(null)
    const { measureElement } = props
    // Effect: registers this row's DOM element with the virtualizer for measuring while it is mounted.
    useLayoutEffect(() => {
        measureElement(rowRef.current)
        return () => measureElement(null)
    }, [measureElement])
    return (
        <div
            ref={rowRef}
            data-index={props.index}
            role="none"
            className="flex min-w-0 flex-col"
        >
            {renderRow(
                props.row,
                props.listProps,
                props.logic,
                props.expandedRowIds,
            )}
        </div>
    )
}
function renderRow(
    row: ResourcePickerRow,
    props: ResourcePickerRowListProps,
    logic: ResourcePickerListLogic,
    expandedRowIds: Record<string, boolean>,
): ReactNode {
    if (row.customContent != null) {
        return <Fragment key={row.rowId}>{row.customContent}</Fragment>
    }
    const isExpanded = logic.isRowExpanded(row, expandedRowIds)
    const itemType =
        row.type === 'create-tag' || row.type === 'create-folder'
            ? 'create-item'
            : row.type
    const canUseDragEvents =
        props.internalReorderEnabled === true ||
        props.folderMemberDragEnabled === true ||
        props.searchResultDropEnabled === true ||
        props.folderMemberDropEnabled === true
    const canDrag =
        row.allowDrag === true &&
        props.mode !== 'readonly' &&
        props.touchMode !== true &&
        (props.internalReorderEnabled === true ||
            props.folderMemberDragEnabled === true)
    const childRows =
        row.type === 'view' && isExpanded && viewRowHasTags(row)
            ? (row.viewTagRows ?? [])
            : []
    const viewEmoji = row.view?.favicon?.trim()
    const reserveIconSlot = props.reserveIconSlot === true
    return (
        <Fragment key={row.rowId}>
            <ResourceRow
                id={row.elementId}
                itemType={itemType}
                title={
                    reserveIconSlot
                        ? row.title
                        : renderViewRowTitle(row.title, row.view?.favicon)
                }
                reserveIconSlot={reserveIconSlot}
                subtitle={row.subtitle}
                className="group/resource-row"
                inset={props.variant === 'filterSidebar'}
                role="treeitem"
                depth={row.depth}
                size={row.size}
                dropDepth={row.dropDepth}
                tabIndex={row.disabled ? undefined : 0}
                aria-selected={row.selected === true}
                aria-expanded={getRowAriaExpanded(row, isExpanded)}
                active={row.active === true}
                selected={row.selected === true}
                highlighted={row.highlighted === true}
                disabled={row.disabled === true}
                muted={row.muted === true}
                unread={row.unread === true}
                creationItem={
                    row.type === 'create-tag' || row.type === 'create-folder'
                }
                dragging={row.dragging === true}
                dropTarget={row.dropTarget === true}
                dropPosition={row.dropPosition}
                touchMode={props.touchMode === true}
                leadingControl={renderLeadingControl(
                    row,
                    props,
                    logic,
                    isExpanded,
                )}
                leadingIcon={
                    renderLeadingIcon(row, props, logic, isExpanded) ??
                    (reserveIconSlot && viewEmoji ? (
                        <span aria-hidden="true">{viewEmoji}</span>
                    ) : undefined)
                }
                trailingContent={renderTrailingContent(row, props)}
                hideTrailingOnHover={row.hideTrailingOnHover}
                hoverActions={renderHoverActions(row, props)}
                forceHoverActionsVisible={row.addChildActive === true}
                menuButtonPosition={row.menuButtonPosition}
                menuActions={row.menuActions ?? []}
                menuOpen={props.openMenuRowId === row.rowId}
                menuAriaLabel={
                    row.menuAriaLabel ??
                    `${rowLabel(row)} actions for "${row.title}"`
                }
                onMenuAction={(action) => props.onMenuAction?.(row, action)}
                onMenuOpen={
                    props.onMenuOpen
                        ? (target) => props.onMenuOpen?.(row, target)
                        : undefined
                }
                data-resource-picker-row-id={row.rowId}
                data-resource-picker-row-type={row.type}
                data-resource-picker-internal-reorder-enabled={
                    props.internalReorderEnabled === true ? 'true' : undefined
                }
                data-resource-picker-folder-member-drag-enabled={
                    props.folderMemberDragEnabled === true ? 'true' : undefined
                }
                data-resource-picker-search-drop-enabled={
                    props.searchResultDropEnabled === true ? 'true' : undefined
                }
                data-resource-picker-folder-member-drop-enabled={
                    props.folderMemberDropEnabled === true ? 'true' : undefined
                }
                {...row.dataAttributes}
                draggable={canDrag}
                onDragStart={(event) => {
                    if (!canDrag) {
                        return
                    }
                    props.onRowDragStart?.(row, event)
                }}
                onDragOver={(event) => {
                    if (!canUseDragEvents) {
                        return
                    }
                    props.onRowDragOver?.(row, event)
                }}
                onDragLeave={(event) => {
                    if (!canUseDragEvents) {
                        return
                    }
                    props.onRowDragLeave?.(row, event)
                }}
                onDrop={(event) => {
                    if (!canUseDragEvents) {
                        return
                    }
                    props.onRowDrop?.(row, event)
                }}
                onDragEnd={(event) => {
                    if (!canDrag) {
                        return
                    }
                    props.onRowDragEnd?.(row, event)
                }}
                onMouseEnter={() => props.onRowMouseEnter?.(row)}
                onMouseLeave={() => props.onRowMouseLeave?.(row)}
                onClick={(event) => {
                    event.stopPropagation()
                    void props.onSelectRow?.(row, event)
                }}
            />
            {childRows.map((childRow) =>
                renderRow(
                    {
                        ...childRow,
                        depth: childRow.depth ?? (row.depth ?? 0) + 1,
                    },
                    props,
                    logic,
                    expandedRowIds,
                ),
            )}
        </Fragment>
    )
}
/** A view row expands to its tag rows, so it has a caret only when it has some. */
function viewRowHasTags(row: ResourcePickerRow): boolean {
    return (row.viewTagRows?.length ?? 0) > 0
}
/** A view row's title: its favicon emoji, if it has one, before the title text. */
export function renderViewRowTitle(
    title: ReactNode,
    favicon: string | undefined,
): ReactNode {
    const emoji = favicon?.trim()
    if (!emoji) {
        return title
    }
    return (
        <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="shrink-0">
                {emoji}
            </span>
            <span className="truncate">{title}</span>
        </span>
    )
}
function rowLabel(row: ResourcePickerRow): string {
    if (row.type === 'folder') return 'Folder'
    if (row.type === 'view') return 'View'
    return 'Tag'
}
function getRowAriaExpanded(
    row: ResourcePickerRow,
    isExpanded: boolean,
): boolean | undefined {
    if (row.type === 'view') {
        return viewRowHasTags(row) ? isExpanded : undefined
    }
    if (row.type === 'folder' || row.expanded != null) {
        return isExpanded
    }
    return undefined
}
function renderLeadingControl(
    row: ResourcePickerRow,
    props: ResourcePickerRowListProps,
    logic: ResourcePickerListLogic,
    isExpanded: boolean,
): ReactNode {
    if (row.leadingControl != null) {
        return row.leadingControl
    }
    if (row.type === 'folder' || (row.type === 'view' && viewRowHasTags(row))) {
        return (
            <TreeItemExpander
                expanded={isExpanded}
                label={`${row.type} "${row.title}"`}
                onToggle={() => logic.toggleRowExpansion(row)}
            />
        )
    }
    if (row.type === 'tag' && (row.depth ?? 0) > 0) {
        return <DotIcon size="12px" className="shrink-0" />
    }
    return undefined
}
function renderLeadingIcon(
    row: ResourcePickerRow,
    props: ResourcePickerRowListProps,
    logic: ResourcePickerListLogic,
    isExpanded: boolean,
): ReactNode {
    if (row.leadingIcon != null) {
        return row.leadingIcon === false ? undefined : row.leadingIcon
    }
    if (row.type === 'content-scope' && row.leadingControl != null) {
        return undefined
    }
    if (row.type === 'content-scope') {
        return <EyeIcon size="14px" className="shrink-0" />
    }
    return undefined
}
function renderTrailingContent(
    row: ResourcePickerRow,
    props: ResourcePickerRowListProps,
): ReactNode {
    if (row.trailingContent != null) {
        return row.trailingContent
    }
    if (
        row.type === 'view' &&
        row.writerGrants &&
        row.writerGrants.length > 0
    ) {
        return (
            <span
                data-feature-part="ViewWriterActionsSlot"
                {...{}}
                className={cn(
                    'relative w-7 h-6 shrink-0 basis-7 inline-flex items-center justify-end',
                    undefined,
                )}
            >
                <span
                    data-feature-part="ViewWriterAvatarGroup"
                    {...{
                        'aria-label': 'Write access',
                    }}
                    className="group-hover/resource-row:opacity-0 group-focus-within/resource-row:opacity-0 group-hover/resource-row:pointer-events-none group-focus-within/resource-row:pointer-events-none inline-flex items-center justify-end"
                >
                    {row.writerGrants.slice(0, 3).map((grant) => (
                        <ViewWriterAvatar
                            key={grant.userId}
                            grant={grant}
                            imageResolverBgModules={
                                props.imageResolverBgModules
                            }
                        />
                    ))}
                </span>
                <span
                    data-feature-part="ViewRowDotsSlot"
                    {...{
                        'aria-hidden': 'true',
                    }}
                    className="group-hover/resource-row:opacity-100 group-focus-within/resource-row:opacity-100 absolute inset-0 inline-flex items-center justify-center opacity-0 pointer-events-none"
                >
                    <EllipsisIcon size="18px" className="shrink-0" />
                </span>
            </span>
        )
    }
    return null
}
function renderHoverActions(
    row: ResourcePickerRow,
    props: ResourcePickerRowListProps,
): ReactNode {
    const actions: ReactNode[] = []
    if (row.hoverActions != null) {
        actions.push(<Fragment key="custom">{row.hoverActions}</Fragment>)
    }
    if (
        row.type === 'folder' &&
        props.mode !== 'readonly' &&
        props.onAddFolderChild != null
    ) {
        actions.push(
            <span
                data-feature-part="LegacyActionContainer"
                {...{
                    key: 'add-child',
                    'data-tag-picker-action-container': 'desktop',
                }}
                className={cn(
                    'flex items-center group-hover/resource-row:opacity-100 group-focus-within/resource-row:opacity-100 group-hover/resource-row:visible group-focus-within/resource-row:visible group-hover/resource-row:pointer-events-auto group-focus-within/resource-row:pointer-events-auto',
                    row.addChildActive === true
                        ? 'opacity-100 visible pointer-events-auto'
                        : 'opacity-0 invisible pointer-events-none',
                )}
            >
                <Button
                    aria-label={`Add to folder "${row.title}"`}
                    onClick={(event) => {
                        event.stopPropagation()
                        const actionContainer = event.currentTarget.closest(
                            '[data-tag-picker-action-container="desktop"]',
                        )
                        if (actionContainer instanceof HTMLElement) {
                            actionContainer.style.opacity = '1'
                            actionContainer.style.visibility = 'visible'
                            actionContainer.style.pointerEvents = 'auto'
                        }
                        const rowElement = event.currentTarget.closest(
                            '[data-tag-picker-row-id]',
                        )
                        if (rowElement instanceof HTMLElement) {
                            rowElement.setAttribute(
                                'data-tag-picker-folder-add-active',
                                'true',
                            )
                        }
                        if (event.currentTarget instanceof HTMLElement) {
                            props.onAddFolderChild?.(row, event.currentTarget)
                        }
                    }}
                    variant={'ghost'}
                    size={'icon-xs'}
                >
                    {<PlusIcon className="shrink-0" />}
                </Button>
            </span>,
        )
    }
    if (
        row.allowReorderHandle === true &&
        props.internalReorderEnabled === true &&
        props.onReorderHandlePointerDown != null
    ) {
        actions.push(
            <Button
                data-feature-part="PickerIconButton"
                {...{
                    key: 'reorder',
                    type: 'button',
                    draggable: true,
                    'aria-label': `Reorder ${row.type} "${row.title}"`,
                    'data-tag-picker-action': 'reorder',
                    onClick: (event) => event.stopPropagation(),
                    onPointerDown: (event: PointerEvent<HTMLButtonElement>) =>
                        props.onReorderHandlePointerDown?.(row, event),
                    onDragStart: (event) => props.onRowDragStart?.(row, event),
                    onDragEnd: (event) => props.onRowDragEnd?.(row, event),
                    children: (
                        <>
                            <GripVerticalIcon
                                size="18px"
                                className="shrink-0"
                            />
                        </>
                    ),
                    variant: 'ghost',
                    size: 'icon-xs',
                }}
            />,
        )
    }
    return actions.length > 0 ? (
        <span
            data-feature-part="RowActionSlot"
            {...{}}
            className={cn('inline-flex items-center gap-1', undefined)}
        >
            {actions}
        </span>
    ) : null
}
