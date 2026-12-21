import { Fragment } from 'react'
import type * as React from 'react'
import type { Placement } from '../overlay'
export type { ListMenuItem } from './items'
import { supportsMenuBehavior, type ListMenuItem } from './items'
import { useOverlay } from '../overlay'
import { Menu, MenuPopup, MenuItem, MenuLinkItem } from '../responsive-menu'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import { Button } from '@/features/core/ui/coss/button'
import { TooltipProvider } from '@/features/core/ui/coss/tooltip'
import { SourceIcon } from '@/features/icons/source-icon'
import { LazyTooltip } from '../lazy-tooltip'
import { useLogic } from '@/features/core/logic/use-logic'
import { ResponsiveListMenuLogic } from './logic'
import {
    ResponsiveActionSheet,
    useMenuIsMobile,
} from '../responsive-menu/surface'

export interface ResponsiveListMenuProps {
    isOpen: boolean
    isMobile?: boolean
    mobileMediaQuery?: string
    items: ListMenuItem[]
    targetRef?: HTMLElement | null
    placement?: Placement
    offset?: number
    width?: number | string
    ariaLabel?: string
    portalContainer?: HTMLElement | ShadowRoot | null
    mobilePortalContainer?: Element | DocumentFragment | null
    onClose: () => void
}

export function ResponsiveListMenu(props: ResponsiveListMenuProps) {
    const isMobilePhone = useMenuIsMobile()
    const { state } = useLogic({
        LogicClass: ResponsiveListMenuLogic,
        deps: {},
        inputs: {
            isMobile:
                props.isMobile ??
                (props.mobileMediaQuery == null ? isMobilePhone : undefined),
            mobileMediaQuery: props.mobileMediaQuery,
        },
    })
    const isMobile =
        props.isMobile ??
        (props.mobileMediaQuery == null ? isMobilePhone : state.isMobile)
    const isMenu = supportsMenuBehavior(props.items)
    const mobilePortalContainer =
        props.mobilePortalContainer ?? props.portalContainer
    const overlay = useOverlay({
        kind: isMenu ? 'menu' : 'popover',
        isOpen: props.isOpen && !isMobile,
        onClose: props.onClose,
        targetRef: props.targetRef,
        placement: props.placement,
        offset: props.offset,
        portalContainer: props.portalContainer ?? undefined,
    })
    if (!props.isOpen) return null
    const body = (
        <ResponsiveMenuItems
            items={props.items}
            isMenu={isMenu}
            isMobile={isMobile}
            ariaLabel={props.ariaLabel}
        />
    )
    if (isMenu) {
        return (
            <Menu
                {...overlay.rootProps}
                isMobile={isMobile}
                open={isMobile ? props.isOpen : overlay.rootProps.open}
                onOpenChange={
                    isMobile
                        ? (open) => {
                              if (!open) props.onClose()
                          }
                        : overlay.rootProps.onOpenChange
                }
                modal={false}
            >
                <MenuPopup
                    {...overlay.positionProps}
                    anchor={props.targetRef}
                    {...overlay.popupProps}
                    {...overlay.focusProps}
                    {...overlay.menuPopupProps}
                    portalProps={overlay.portalProps}
                    portalContainer={
                        isMobile ? mobilePortalContainer : undefined
                    }
                    aria-label={props.ariaLabel}
                    style={{ width: props.width }}
                >
                    {body}
                </MenuPopup>
            </Menu>
        )
    }
    if (isMobile) {
        return (
            <ResponsiveActionSheet
                portalContainer={mobilePortalContainer}
                ariaLabel={props.ariaLabel}
                onClose={props.onClose}
            >
                {body}
            </ResponsiveActionSheet>
        )
    }
    return (
        <Popover {...overlay.rootProps} modal={false}>
            <PopoverPopup
                {...overlay.positionProps}
                anchor={props.targetRef}
                {...overlay.popupProps}
                {...overlay.focusProps}
                portalProps={overlay.portalProps}
                aria-label={props.ariaLabel}
                style={{ width: props.width }}
            >
                {body}
            </PopoverPopup>
        </Popover>
    )
}

function ResponsiveMenuItems({
    items,
    isMenu,
    isMobile,
    ariaLabel,
}: {
    items: ListMenuItem[]
    isMenu: boolean
    /** A bottom sheet: the thumb-sized rows of the other mobile sheets. */
    isMobile: boolean
    ariaLabel?: string
}) {
    const ItemButton = isMobile ? MobileSheetButton : Button
    const listProps = {
        role: 'list',
        'aria-label': ariaLabel,
        className: 'flex flex-col gap-1',
    }
    const rows = items.map((item, index) => {
        const content = (
            <>
                {item.iconComponent ??
                    (item.icon ? (
                        <SourceIcon
                            icon={item.icon}
                            originalImage={item.iconOriginalImage}
                        />
                    ) : null)}
                <span className="min-w-0 flex-1">
                    {item.content ?? item.label}
                </span>
                {isMenu && item.endAdornment}
            </>
        )
        const shared = {
            'aria-label': item.ariaLabel,
            title: item.title,
            'aria-disabled': item.disabled,
            'data-action-id': item.id,
            'data-testid': item.testId,
            onClick: (event: React.MouseEvent<HTMLElement>) => {
                if (item.disabled) {
                    event.preventDefault()
                    return
                }
                item.onClick(event)
            },
        }
        const action = isMenu ? (
            item.href ? (
                <MenuLinkItem
                    {...shared}
                    href={item.disabled ? undefined : item.href}
                    target={item.target}
                    rel={item.rel}
                    closeOnClick={isMobile}
                >
                    {content}
                </MenuLinkItem>
            ) : (
                <MenuItem
                    {...shared}
                    disabled={item.disabled}
                    closeOnClick={isMobile}
                    label={
                        item.ariaLabel ??
                        (typeof item.label === 'string' ||
                        typeof item.label === 'number'
                            ? String(item.label)
                            : undefined)
                    }
                >
                    {content}
                </MenuItem>
            )
        ) : (
            <div
                role="listitem"
                className="flex items-center"
                data-result-card-interactive={
                    item.secondaryAction || item.endAdornment
                        ? 'true'
                        : undefined
                }
            >
                <ItemButton
                    {...shared}
                    variant="ghost"
                    disabled={item.disabled}
                    role={item.role === 'menuitem' ? undefined : item.role}
                    render={
                        item.href ? (
                            <a
                                href={item.href}
                                target={item.target}
                                rel={item.rel}
                            >
                                {content}
                            </a>
                        ) : undefined
                    }
                >
                    {content}
                </ItemButton>
                {item.secondaryAction && (
                    <span
                        role="presentation"
                        onPointerDown={(event) => event.stopPropagation()}
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label={item.secondaryAction.ariaLabel}
                            disabled={
                                item.disabled || item.secondaryAction.isDisabled
                            }
                            onClick={(event) => {
                                event.preventDefault()
                                event.stopPropagation()
                                item.secondaryAction?.onClick(event)
                            }}
                        >
                            <SourceIcon icon={item.secondaryAction.icon} />
                        </Button>
                    </span>
                )}
                {item.endAdornment}
            </div>
        )
        return item.tooltipContent == null ? (
            <Fragment key={item.id ?? index}>{action}</Fragment>
        ) : (
            <ResponsiveItemTooltip key={item.id ?? index} item={item}>
                {action}
            </ResponsiveItemTooltip>
        )
    })
    return (
        <TooltipProvider>
            {/* Menu rows stay direct children of the popup's list, which spaces them. */}
            {isMenu ? rows : <div {...listProps}>{rows}</div>}
        </TooltipProvider>
    )
}

function ResponsiveItemTooltip({
    item,
    children,
}: {
    item: ListMenuItem
    children: React.ReactNode
}) {
    return (
        <LazyTooltip
            render={<div />}
            placement={item.tooltipPlacement ?? 'top'}
            sideOffset={4}
            content={item.tooltipContent}
        >
            {children}
        </LazyTooltip>
    )
}
