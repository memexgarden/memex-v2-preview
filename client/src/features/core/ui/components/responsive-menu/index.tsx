import type * as React from 'react'
import {
    createContext,
    useContext,
    useId,
    useImperativeHandle,
    useRef,
} from 'react'
import { createPortal } from 'react-dom'
import * as Coss from '@/features/core/ui/coss/menu'
import {
    DrawerMenuGroup,
    DrawerMenuGroupLabel,
} from '@/features/core/ui/coss/drawer'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ResponsivePopupLogic } from './logic'
import {
    dataAttributes,
    desktopPortalContainer,
    reportSurface,
    ResponsiveActionSheet,
    type ResponsiveSurfaceProps,
    useMenuIsMobile,
} from './surface'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '@/features/icons'

const { MenuPrimitive: Primitive } = Coss

type MenuProps<Payload> = Coss.MenuPrimitive.Root.Props<Payload> & {
    isMobile?: boolean
}

type MenuContextValue = {
    logic: ResponsivePopupLogic<Coss.MenuPrimitive.Root.ChangeEventDetails>
    openProp: boolean | undefined
    close: () => void
}

const MobileMenu = createContext<MenuContextValue | null>(null)
const MobileMenuPortal =
    createContext<React.ComponentProps<typeof Coss.MenuPortal>['container']>(
        undefined,
    )
const MobileSubmenu = createContext<{
    id: string
    parentId: string | null
} | null>(null)

export function Menu<Payload>({ isMobile, ...props }: MenuProps<Payload>) {
    const mobile = useMenuIsMobile(isMobile)
    return mobile ? (
        <MobileMenuRoot {...props} />
    ) : (
        <MobileMenu.Provider value={null}>
            <Coss.Menu {...props} />
        </MobileMenu.Provider>
    )
}

function MobileMenuRoot<Payload>(
    props: Coss.MenuPrimitive.Root.Props<Payload>,
) {
    const actions = useRef<Coss.MenuPrimitive.Root.Actions>(null)
    const { logic, state } = useLogic({
        LogicClass:
            ResponsivePopupLogic<Coss.MenuPrimitive.Root.ChangeEventDetails>,
        deps: {},
        inputs: {
            open: props.open,
            defaultOpen: props.defaultOpen,
            onOpenChange: props.onOpenChange,
        },
    })
    useImperativeHandle(props.actionsRef, () => ({
        close: () => actions.current?.close(),
        unmount: () => actions.current?.unmount(),
    }))
    const open = props.open ?? state.open
    return (
        <MobileMenu.Provider
            value={{
                logic,
                openProp: props.open,
                close: () => actions.current?.close(),
            }}
        >
            <MobileSubmenu.Provider value={null}>
                <Coss.Menu
                    {...props}
                    modal={false}
                    open={open}
                    actionsRef={actions}
                    onOpenChange={logic.changeOpen}
                />
            </MobileSubmenu.Provider>
        </MobileMenu.Provider>
    )
}

export function MenuPopup({
    portalContainer,
    onSurfaceElementChange,
    ...props
}: React.ComponentProps<typeof Coss.MenuPopup> & ResponsiveSurfaceProps) {
    const mobile = useContext(MobileMenu)
    const inheritedContainer = useContext(MobileMenuPortal)
    const container =
        portalContainer ?? props.portalProps?.container ?? inheritedContainer
    if (!mobile) {
        return (
            <Coss.MenuPopup
                {...props}
                portalProps={{
                    ...props.portalProps,
                    container:
                        desktopPortalContainer(portalContainer) ??
                        props.portalProps?.container,
                }}
                ref={
                    onSurfaceElementChange
                        ? (element) =>
                              reportSurface(
                                  element,
                                  props.ref,
                                  onSurfaceElementChange,
                                  false,
                              )
                        : props.ref
                }
            />
        )
    }
    return (
        <MobileMenuPopup
            {...props}
            mobile={mobile}
            container={container}
            onSurfaceElementChange={onSurfaceElementChange}
        />
    )
}

function MobileMenuPopup({
    mobile,
    container,
    onSurfaceElementChange,
    ...props
}: React.ComponentProps<typeof Coss.MenuPopup> & {
    mobile: MenuContextValue
    container:
        | React.ComponentProps<typeof Coss.MenuPortal>['container']
        | ResponsiveSurfaceProps['portalContainer']
    onSurfaceElementChange?: ResponsiveSurfaceProps['onSurfaceElementChange']
}) {
    const state = useLogicState(mobile.logic)
    const sheetContent = useRef<HTMLDivElement>(null)
    if (!(mobile.openProp ?? state.open)) return null
    const { setSubmenuHost } = mobile.logic
    const {
        children,
        ref,
        'aria-label': ariaLabel,
        'aria-labelledby': ariaLabelledBy,
        onMouseDown,
        onClick,
        onKeyDown,
        onKeyDownCapture,
        id,
        anchor,
    } = props
    return (
        <ResponsiveActionSheet
            portalContainer={
                container != null && 'current' in container
                    ? container.current
                    : container
            }
            ariaLabel={ariaLabel}
            onClose={mobile.close}
        >
            <div ref={sheetContent} />
            <Primitive.Portal container={sheetContent}>
                {/* Base UI keeps the positioner transparent until it has positioned against its anchor. */}
                <Primitive.Positioner
                    anchor={anchor}
                    className="static! transform-none!"
                >
                    <Primitive.Popup
                        {...dataAttributes(props)}
                        id={id}
                        aria-label={ariaLabel}
                        aria-labelledby={ariaLabelledBy}
                        onMouseDown={onMouseDown}
                        onClick={onClick}
                        onKeyDown={onKeyDown}
                        onKeyDownCapture={onKeyDownCapture}
                        finalFocus={false}
                        ref={(element) =>
                            reportSurface(
                                element,
                                ref,
                                onSurfaceElementChange,
                                true,
                            )
                        }
                    >
                        <div
                            className="flex flex-col gap-1"
                            hidden={state.submenu != null}
                        >
                            {children}
                        </div>
                        <div
                            ref={setSubmenuHost}
                            hidden={state.submenu == null}
                        />
                    </Primitive.Popup>
                </Primitive.Positioner>
            </Primitive.Portal>
        </ResponsiveActionSheet>
    )
}

export function MenuItem({
    inset,
    variant,
    ...props
}: React.ComponentProps<typeof Coss.MenuItem>) {
    return useContext(MobileMenu) ? (
        <Primitive.Item
            {...props}
            nativeButton={props.nativeButton ?? props.render == null}
            render={
                props.render ?? (
                    <MobileSheetButton
                        variant={
                            variant === 'destructive' ? 'destructive' : 'ghost'
                        }
                    />
                )
            }
        />
    ) : (
        <Coss.MenuItem {...props} inset={inset} variant={variant} />
    )
}

export function MenuLinkItem({
    inset,
    variant,
    ...props
}: React.ComponentProps<typeof Coss.MenuLinkItem>) {
    return useContext(MobileMenu) ? (
        <Primitive.LinkItem
            closeOnClick
            {...props}
            render={
                props.render ?? (
                    <MobileSheetButton
                        variant={
                            variant === 'destructive' ? 'destructive' : 'ghost'
                        }
                        render={<a href={props.href}>{props.children}</a>}
                    />
                )
            }
        />
    ) : (
        <Coss.MenuLinkItem {...props} inset={inset} variant={variant} />
    )
}

export function MenuCheckboxItem({
    variant,
    children,
    ...props
}: React.ComponentProps<typeof Coss.MenuCheckboxItem>) {
    return useContext(MobileMenu) ? (
        <Primitive.CheckboxItem
            {...props}
            nativeButton={props.nativeButton ?? props.render == null}
            render={props.render ?? <MobileSheetButton />}
        >
            <span className="flex-1">{children}</span>
            <Primitive.CheckboxItemIndicator>
                <CheckIcon size={20} className="shrink-0" />
            </Primitive.CheckboxItemIndicator>
        </Primitive.CheckboxItem>
    ) : (
        <Coss.MenuCheckboxItem {...props} variant={variant}>
            {children}
        </Coss.MenuCheckboxItem>
    )
}

export function MenuRadioItem({
    children,
    icon,
    ...props
}: React.ComponentProps<typeof Coss.MenuRadioItem>) {
    return useContext(MobileMenu) ? (
        <Primitive.RadioItem
            {...props}
            nativeButton={props.nativeButton ?? props.render == null}
            render={props.render ?? <MobileSheetButton />}
        >
            {icon}
            <span className="flex-1">{children}</span>
            <Primitive.RadioItemIndicator>
                <CheckIcon size={20} className="shrink-0" />
            </Primitive.RadioItemIndicator>
        </Primitive.RadioItem>
    ) : (
        <Coss.MenuRadioItem {...props} icon={icon}>
            {children}
        </Coss.MenuRadioItem>
    )
}

export function MenuGroup(props: React.ComponentProps<typeof Coss.MenuGroup>) {
    return useContext(MobileMenu) ? (
        <Primitive.Group
            {...props}
            render={
                props.render ?? <DrawerMenuGroup className="mt-2 first:mt-0" />
            }
        />
    ) : (
        <Coss.MenuGroup {...props} />
    )
}

export function MenuGroupLabel({
    inset,
    ...props
}: React.ComponentProps<typeof Coss.MenuGroupLabel>) {
    return useContext(MobileMenu) ? (
        <Primitive.GroupLabel
            {...props}
            render={props.render ?? <DrawerMenuGroupLabel />}
        />
    ) : (
        <Coss.MenuGroupLabel {...props} inset={inset} />
    )
}

export function MenuSeparator(
    props: React.ComponentProps<typeof Coss.MenuSeparator>,
) {
    return useContext(MobileMenu) ? (
        <Primitive.Separator
            {...props}
            render={props.render ?? <div className="h-2" />}
        />
    ) : (
        <Coss.MenuSeparator {...props} />
    )
}

export function MenuSub(props: React.ComponentProps<typeof Coss.MenuSub>) {
    const mobile = useContext(MobileMenu)
    const parent = useContext(MobileSubmenu)
    const id = useId()
    return mobile ? (
        <MobileSubmenu.Provider value={{ id, parentId: parent?.id ?? null }}>
            {props.children}
        </MobileSubmenu.Provider>
    ) : (
        <Coss.MenuSub {...props} />
    )
}

export function MenuSubTrigger({
    children,
    mobileLabel,
    inset,
    delay,
    closeDelay,
    openOnHover,
    render,
    className,
    style,
    ...props
}: React.ComponentProps<typeof Coss.MenuSubTrigger> & {
    mobileLabel?: string
}) {
    const mobile = useContext(MobileMenu)
    const sub = useContext(MobileSubmenu)
    const mobileRender = mobileLabel == null ? render : undefined
    if (mobile && sub) {
        return (
            <MobileMenuSubTrigger
                {...props}
                mobile={mobile}
                sub={sub}
                mobileLabel={mobileLabel}
                mobileRender={mobileRender}
                className={className}
                style={style}
            >
                {children}
            </MobileMenuSubTrigger>
        )
    }
    return mobileLabel != null ? (
        // A custom control on desktop (for example an icon button): no row look.
        <Primitive.SubmenuTrigger
            {...props}
            delay={delay}
            openOnHover={openOnHover}
            render={render}
            style={style}
            className={className}
            closeDelay={closeDelay}
        >
            {children}
        </Primitive.SubmenuTrigger>
    ) : (
        <Coss.MenuSubTrigger
            {...props}
            inset={inset}
            delay={delay}
            openOnHover={openOnHover}
            render={render}
            style={style}
            className={className}
            closeDelay={closeDelay}
        >
            {children}
        </Coss.MenuSubTrigger>
    )
}

export function MenuSubPopup({
    children,
    ...props
}: React.ComponentProps<typeof Coss.MenuSubPopup>) {
    const mobile = useContext(MobileMenu)
    const sub = useContext(MobileSubmenu)
    if (!mobile || !sub)
        return <Coss.MenuSubPopup {...props}>{children}</Coss.MenuSubPopup>
    return (
        <MobileMenuSubPopup mobile={mobile} sub={sub}>
            {children}
        </MobileMenuSubPopup>
    )
}

function MobileMenuSubTrigger({
    mobile,
    sub,
    children,
    mobileLabel,
    mobileRender,
    className,
    style,
    ...props
}: Omit<
    React.ComponentProps<typeof Coss.MenuSubTrigger>,
    'inset' | 'delay' | 'closeDelay' | 'openOnHover' | 'render'
> & {
    mobile: MenuContextValue
    sub: { id: string; parentId: string | null }
    mobileLabel?: string
    mobileRender: React.ComponentProps<typeof Coss.MenuSubTrigger>['render']
}) {
    const state = useLogicState(mobile.logic)
    return (
        <Primitive.Item
            {...props}
            closeOnClick={false}
            nativeButton={props.nativeButton ?? mobileRender == null}
            render={
                typeof mobileRender === 'function'
                    ? (elementProps, itemState) =>
                          mobileRender(elementProps, {
                              ...itemState,
                              open: state.submenu === sub.id,
                          })
                    : (mobileRender ?? <MobileSheetButton />)
            }
            className={
                typeof className === 'function'
                    ? (itemState) =>
                          className({
                              ...itemState,
                              open: state.submenu === sub.id,
                          })
                    : className
            }
            style={
                typeof style === 'function'
                    ? (itemState) =>
                          style({
                              ...itemState,
                              open: state.submenu === sub.id,
                          })
                    : style
            }
            onClick={(event) => {
                props.onClick?.(event)
                if (!event.defaultPrevented) mobile.logic.showSubmenu(sub.id)
            }}
        >
            {mobileLabel ?? children}
            <ChevronRightIcon className="ms-auto" />
        </Primitive.Item>
    )
}

function MobileMenuSubPopup({
    mobile,
    sub,
    children,
}: {
    mobile: MenuContextValue
    sub: { id: string; parentId: string | null }
    children: React.ReactNode
}) {
    const state = useLogicState(mobile.logic)
    if (state.submenuHost == null) return null
    return createPortal(
        <div className="flex flex-col gap-1" hidden={state.submenu !== sub.id}>
            <Primitive.Item
                closeOnClick={false}
                nativeButton
                render={<MobileSheetButton />}
                onClick={() => mobile.logic.showSubmenu(sub.parentId)}
            >
                <ChevronLeftIcon size={20} className="shrink-0" />
                Back
            </Primitive.Item>
            {children}
        </div>,
        state.submenuHost,
    )
}

export {
    MenuCreateHandle,
    MenuPrimitive,
    MenuRadioGroup,
    MenuShortcut,
    MenuTrigger,
} from '@/features/core/ui/coss/menu'
export {
    MenuCreateHandle as DropdownMenuCreateHandle,
    MenuTrigger as DropdownMenuTrigger,
    MenuRadioGroup as DropdownMenuRadioGroup,
    MenuShortcut as DropdownMenuShortcut,
} from '@/features/core/ui/coss/menu'

export function MenuPortal(
    props: React.ComponentProps<typeof Coss.MenuPortal>,
) {
    return useContext(MobileMenu) ? (
        <MobileMenuPortal.Provider value={props.container}>
            {props.children}
        </MobileMenuPortal.Provider>
    ) : (
        <Coss.MenuPortal {...props} />
    )
}

export {
    Menu as DropdownMenu,
    MenuPortal as DropdownMenuPortal,
    MenuPopup as DropdownMenuContent,
    MenuGroup as DropdownMenuGroup,
    MenuItem as DropdownMenuItem,
    MenuCheckboxItem as DropdownMenuCheckboxItem,
    MenuRadioItem as DropdownMenuRadioItem,
    MenuGroupLabel as DropdownMenuLabel,
    MenuSeparator as DropdownMenuSeparator,
    MenuSub as DropdownMenuSub,
    MenuSubTrigger as DropdownMenuSubTrigger,
    MenuSubPopup as DropdownMenuSubContent,
}
