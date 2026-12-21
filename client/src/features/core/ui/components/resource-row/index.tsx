import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { SourceIcon } from '@/features/icons/source-icon'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { Checkbox } from '@/features/core/ui/coss/checkbox'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Button } from '@/features/core/ui/coss/button'
import {
    TreeItem,
    type TreeItemProps,
} from '@/features/core/ui/project-registry/tree/tree'
import type {
    HTMLAttributes,
    KeyboardEvent,
    MouseEvent,
    PointerEvent,
    ReactNode,
} from 'react'

import type { IconSource } from '@/features/icons/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { ResourceRowLogic } from './logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { EllipsisIcon } from '@/features/icons'

export type ResourceRowItemType =
    | 'tag'
    | 'folder'
    | 'view'
    | 'content-scope'
    | 'create-item'
    | 'option'

export type ResourceRowMenuActionId =
    | 'add-to-ai'
    | 'edit'
    | 'delete'
    | 'share'
    | 'remove-from-folder'
    | 'add-child'

export interface ResourceRowMenuAction {
    id: ResourceRowMenuActionId | string
    label: ReactNode
    icon?: IconSource
    tooltip?: ReactNode
    disabled?: boolean
    testId?: string
}

export interface ResourceRowProps extends Omit<
    HTMLAttributes<HTMLDivElement>,
    'title' | 'onClick'
> {
    itemType: ResourceRowItemType
    /** A stock `Button` size. Defaults from `itemType`: `sm` for `content-scope`, otherwise `default`. */
    size?: TreeItemProps['size']
    title: ReactNode
    subtitle?: ReactNode
    leadingIcon?: ReactNode
    /** A fixed 16 px slot holds `leadingIcon`, empty when there is none, so titles start in one line. Set it on every row of a list that has icons. */
    reserveIconSlot?: boolean
    leadingControl?: ReactNode
    trailingContent?: ReactNode
    hideTrailingOnHover?: boolean
    hoverActions?: ReactNode
    forceHoverActionsVisible?: boolean
    menuButtonPosition?: 'beforeTrailing' | 'afterTrailing'
    active?: boolean
    selected?: boolean
    /** The row the arrow keys reached. */
    highlighted?: boolean
    disabled?: boolean
    muted?: boolean
    creationItem?: boolean
    unread?: boolean
    dropTarget?: boolean
    dropPosition?: 'inside' | 'before' | 'after'
    dragging?: boolean
    /** Nesting level of the row; sets its indent and `aria-level`. */
    depth?: number
    /** Width class of one indent column. Default `w-4`. */
    indentClassName?: string
    /** The `TreeItem` start padding that lines a sidebar section's rows up with its header. */
    inset?: TreeItemProps['inset']
    sectionHeader?: TreeItemProps['sectionHeader']
    /** Depth of the drop line for a before or after drop. */
    dropDepth?: number
    /** Touch-input behavior only. Do not use this for responsive layout state. */
    touchMode?: boolean
    menuActions?: ResourceRowMenuAction[]
    menuAriaLabel?: string
    /** The caller's menu (opened through `onMenuOpen`) is open, so the menu button stays shown as its anchor. */
    menuOpen?: boolean
    onMenuOpen?: (target: HTMLElement) => void
    onClick?: (
        event:
            | MouseEvent<HTMLDivElement>
            | KeyboardEvent<HTMLDivElement>
            | PointerEvent<HTMLDivElement>,
    ) => void
    onMenuAction?: (action: ResourceRowMenuAction) => void
}

export interface ResourceRowSkeletonProps extends HTMLAttributes<HTMLDivElement> {
    titleWidth?: string
    itemType?: ResourceRowItemType
    /** Touch-input behavior only. Do not use this for responsive layout state. */
    touchMode?: boolean
}

export function ResourceRowSkeleton({
    titleWidth = '62%',
    itemType = 'tag',
    touchMode = false,
    ...rootProps
}: ResourceRowSkeletonProps) {
    return (
        <div
            {...rootProps}
            data-resource-row-type={itemType}
            data-touch-mode={touchMode || undefined}
        >
            <div>
                <div>
                    <Skeleton aria-hidden="true" />
                </div>
                <div>
                    <Skeleton
                        aria-hidden="true"
                        style={{ width: titleWidth }}
                    />
                </div>
            </div>
        </div>
    )
}

export function ResourceRow(props: ResourceRowProps) {
    const inputs1 = props
    const { logic, state } = useLogic({
        LogicClass: ResourceRowLogic,
        deps: {},
        inputs: inputs1,
    })
    const {
        itemType,
        size,
        title,
        subtitle,
        leadingIcon,
        reserveIconSlot = false,
        leadingControl,
        trailingContent,
        hideTrailingOnHover = false,
        hoverActions,
        forceHoverActionsVisible = false,
        menuButtonPosition = 'afterTrailing',
        active = false,
        selected = false,
        highlighted = false,
        disabled = false,
        muted = false,
        creationItem = false,
        unread = false,
        dropTarget = false,
        dropPosition,
        dragging = false,
        depth,
        indentClassName,
        inset,
        sectionHeader,
        dropDepth,
        touchMode = false,
        menuActions = [],
        menuAriaLabel,
        menuOpen = false,
        onMenuOpen,
        onClick: rowOnClick,
        onMenuAction,
        onKeyDown: rowOnKeyDown,
        onPointerDown: rowOnPointerDown,
        onPointerMove: rowOnPointerMove,
        onPointerUp: rowOnPointerUp,
        onPointerCancel: rowOnPointerCancel,
        children,
        ...rootProps
    } = props
    void onMenuOpen
    void rowOnClick
    void rowOnKeyDown
    void rowOnPointerDown
    void rowOnPointerMove
    void rowOnPointerUp
    void rowOnPointerCancel
    const hasMenu = menuActions.length > 0 && onMenuAction != null
    const unreadLabel = itemType === 'view' ? 'New activity' : 'New entries'
    const menuButton = hasMenu ? (
        <div className="flex items-center gap-2">
            {unread ? (
                <span className="size-2 bg-primary" aria-label={unreadLabel} />
            ) : null}
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label={menuAriaLabel ?? 'Row actions'}
                className={
                    state.menuTarget != null ||
                    menuOpen ||
                    state.touchActionsVisible ||
                    touchMode
                        ? undefined
                        : 'hidden group-hover:inline-flex group-focus-within:inline-flex'
                }
                onPointerEnter={logic.mountMenu}
                onPointerDown={logic.mountMenu}
                onFocus={logic.mountMenu}
                onClick={logic.openMenu}
            >
                <EllipsisIcon />
            </Button>
        </div>
    ) : null
    return (
        <>
            <TreeItem
                {...rootProps}
                size={size ?? (itemType === 'content-scope' ? 'sm' : 'default')}
                depth={depth}
                indentClassName={indentClassName}
                inset={inset}
                sectionHeader={sectionHeader}
                dropDepth={dropDepth}
                active={active}
                selected={selected}
                highlighted={highlighted}
                disabled={disabled}
                muted={muted}
                dragging={dragging}
                dropTarget={dropTarget}
                dropPosition={dropPosition}
                tabIndex={
                    rootProps.tabIndex ??
                    (!disabled &&
                    (rowOnClick != null || hoverActions != null || hasMenu)
                        ? 0
                        : undefined)
                }
                role={rootProps.role ?? 'button'}
                data-creation-item={creationItem || undefined}
                data-hide-trailing-on-hover={hideTrailingOnHover || undefined}
                data-force-hover-actions-visible={
                    forceHoverActionsVisible || undefined
                }
                data-touch-mode={touchMode || undefined}
                data-resource-row-type={itemType}
                data-resource-row-touch-actions-visible={
                    state.touchActionsVisible === true ? 'true' : undefined
                }
                onClick={logic.handleActivate}
                onKeyDown={logic.handleKeyDown}
                onPointerDown={logic.handlePointerDown}
                onPointerMove={logic.handlePointerMove}
                onPointerUp={logic.handlePointerUp}
                onPointerCancel={logic.handlePointerCancel}
            >
                {children}
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    {leadingControl != null ? (
                        <div>{leadingControl}</div>
                    ) : null}
                    {reserveIconSlot ? (
                        <span className="flex size-4 shrink-0 items-center justify-center">
                            {leadingIcon}
                        </span>
                    ) : leadingIcon != null ? (
                        <div>{leadingIcon}</div>
                    ) : null}
                    <div className="min-w-0 flex-1 text-left">
                        <div
                            className={cn(
                                'truncate',
                                size === 'xl' && 'font-semibold',
                            )}
                        >
                            {title}
                        </div>
                        {subtitle != null ? (
                            <div className="truncate text-xs text-muted-foreground">
                                {subtitle}
                            </div>
                        ) : null}
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    {menuButtonPosition === 'beforeTrailing'
                        ? menuButton
                        : null}
                    {trailingContent != null ? (
                        <div
                            className={cn(
                                'flex items-center',
                                hideTrailingOnHover &&
                                    'group-hover:hidden group-focus-within:hidden',
                            )}
                        >
                            {trailingContent}
                        </div>
                    ) : null}
                    {unread && !hasMenu ? (
                        <span
                            className="size-2 bg-primary"
                            aria-label={unreadLabel}
                        />
                    ) : null}
                    {hoverActions != null ? (
                        <div
                            className={cn(
                                'items-center gap-1',
                                forceHoverActionsVisible ||
                                    state.touchActionsVisible ||
                                    touchMode
                                    ? 'flex'
                                    : 'hidden group-hover:flex group-focus-within:flex',
                            )}
                        >
                            {hoverActions}
                        </div>
                    ) : null}
                    {menuButtonPosition === 'afterTrailing' ? menuButton : null}
                    {selected ? (
                        <Checkbox checked aria-label="Selected" />
                    ) : null}
                </div>
            </TreeItem>
            {state.menuMounted === true && hasMenu ? (
                <ResourceRowMenu
                    menuActions={menuActions}
                    menuTarget={state.menuTarget}
                    onClose={logic.closeMenu}
                    onMenuAction={logic.runMenuAction}
                />
            ) : null}
        </>
    )
}

/**
 * The row's action menu. The row mounts it on the first hover, press or
 * focus of its menu button, so a row whose menu was never reached costs no
 * menu root or overlay binding. It stays mounted afterwards.
 */
function ResourceRowMenu({
    menuActions,
    menuTarget,
    onClose,
    onMenuAction,
}: {
    menuActions: ResourceRowMenuAction[]
    menuTarget: HTMLElement | undefined
    onClose: () => void
    onMenuAction: (action: ResourceRowMenuAction) => void
}) {
    const o = useResponsiveOverlay({
        kind: 'menu',
        isOpen: menuTarget != null,
        onClose,
        targetRef: menuTarget,
        placement: 'bottom-end',
    })
    return (
        <Menu {...o.rootProps} modal={false}>
            <MenuPopup
                anchor={menuTarget}
                {...o.positionProps}
                portalProps={o.portalProps}
                {...o.popupProps}
                {...o.focusProps}
                {...o.menuPopupProps}
            >
                {menuActions.map((action) => (
                    <LazyTooltip
                        key={action.id}
                        render={
                            <MenuItem
                                disabled={action.disabled}
                                data-testid={action.testId}
                                title={
                                    typeof action.tooltip === 'string'
                                        ? action.tooltip
                                        : undefined
                                }
                                onClick={() => onMenuAction(action)}
                            >
                                {action.icon && (
                                    <SourceIcon icon={action.icon} />
                                )}
                                {action.label}
                            </MenuItem>
                        }
                        content={action.tooltip}
                    />
                ))}
            </MenuPopup>
        </Menu>
    )
}
