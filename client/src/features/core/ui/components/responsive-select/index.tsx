import type * as React from 'react'
import { createContext, useContext, useImperativeHandle, useRef } from 'react'
import * as Coss from '@/features/core/ui/coss/select'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ResponsivePopupLogic } from '../responsive-menu/logic'
import {
    dataAttributes,
    desktopPortalContainer,
    reportSurface,
    ResponsiveActionSheet,
    type ResponsiveSurfaceProps,
    useMenuIsMobile,
} from '../responsive-menu/surface'
import { CheckIcon } from '@/features/icons'

const { SelectPrimitive: Primitive } = Coss

type SelectProps<
    Value,
    Multiple extends boolean | undefined,
> = Coss.SelectPrimitive.Root.Props<Value, Multiple> & {
    isMobile?: boolean
}

type SelectContextValue = {
    logic: ResponsivePopupLogic<Coss.SelectPrimitive.Root.OpenChangeEventDetails>
    openProp: boolean | undefined
    close: () => void
}

const MobileSelect = createContext<SelectContextValue | null>(null)

export function Select<Value, Multiple extends boolean | undefined = false>({
    isMobile,
    ...props
}: SelectProps<Value, Multiple>) {
    const mobile = useMenuIsMobile(isMobile)
    return mobile ? (
        <MobileSelectRoot {...props} />
    ) : (
        <MobileSelect.Provider value={null}>
            <Coss.Select {...props} />
        </MobileSelect.Provider>
    )
}

function MobileSelectRoot<Value, Multiple extends boolean | undefined>(
    props: Coss.SelectPrimitive.Root.Props<Value, Multiple>,
) {
    const actions = useRef<Coss.SelectPrimitive.Root.Actions>(null)
    const { logic, state } = useLogic({
        LogicClass:
            ResponsivePopupLogic<Coss.SelectPrimitive.Root.OpenChangeEventDetails>,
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
        <MobileSelect.Provider
            value={{
                logic,
                openProp: props.open,
                close: () => actions.current?.close(),
            }}
        >
            <Coss.Select
                {...props}
                modal={false}
                open={open}
                actionsRef={actions}
                onOpenChange={logic.changeOpen}
            />
        </MobileSelect.Provider>
    )
}

export function SelectTrigger({
    children,
    mobileChildren,
    mobileRender,
    size,
    ...props
}: React.ComponentProps<typeof Coss.SelectTrigger> & {
    mobileChildren?: React.ReactNode
    mobileRender?: Coss.SelectPrimitive.Trigger.Props['render']
}) {
    const mobile = useContext(MobileSelect)
    if (mobile && mobileRender) {
        return (
            <Primitive.Trigger {...props} render={mobileRender}>
                {mobileChildren ?? children}
            </Primitive.Trigger>
        )
    }
    return (
        <Coss.SelectTrigger {...props} size={size}>
            {mobile ? (mobileChildren ?? children) : children}
        </Coss.SelectTrigger>
    )
}

export function SelectPopup({
    portalContainer,
    onSurfaceElementChange,
    ...props
}: React.ComponentProps<typeof Coss.SelectPopup> & ResponsiveSurfaceProps) {
    const mobile = useContext(MobileSelect)
    const container = portalContainer ?? props.portalProps?.container
    if (!mobile) {
        return (
            <Coss.SelectPopup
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
        <MobileSelectPopup
            {...props}
            mobile={mobile}
            portalContainer={portalContainer}
            container={container}
            onSurfaceElementChange={onSurfaceElementChange}
        />
    )
}

function MobileSelectPopup({
    mobile,
    portalContainer,
    container,
    onSurfaceElementChange,
    ...props
}: React.ComponentProps<typeof Coss.SelectPopup> & {
    mobile: SelectContextValue
    portalContainer?: ResponsiveSurfaceProps['portalContainer']
    container: React.ComponentProps<
        typeof Coss.SelectPopup
    >['portalProps'] extends { container?: infer C } | undefined
        ? C | ResponsiveSurfaceProps['portalContainer']
        : ResponsiveSurfaceProps['portalContainer']
    onSurfaceElementChange?: ResponsiveSurfaceProps['onSurfaceElementChange']
}) {
    const state = useLogicState(mobile.logic)
    const sheetContent = useRef<HTMLDivElement>(null)
    // Keep item labels and typeahead registered when Base UI needs the closed list.
    if (!(mobile.openProp ?? state.open)) {
        return (
            <Primitive.Portal
                container={
                    desktopPortalContainer(portalContainer) ??
                    props.portalProps?.container
                }
            >
                <div hidden>
                    <Primitive.Positioner alignItemWithTrigger={false}>
                        <Primitive.Popup>{props.children}</Primitive.Popup>
                    </Primitive.Positioner>
                </div>
            </Primitive.Portal>
        )
    }
    const {
        children,
        ref,
        'aria-label': ariaLabel,
        'aria-labelledby': ariaLabelledBy,
        onMouseDown,
        onClick,
        onKeyDown,
        onKeyDownCapture,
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
                <Primitive.Positioner
                    alignItemWithTrigger={false}
                    className="static! transform-none!"
                >
                    <Primitive.Popup
                        {...dataAttributes(props)}
                        className="flex flex-col gap-1"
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
                        {children}
                    </Primitive.Popup>
                </Primitive.Positioner>
            </Primitive.Portal>
        </ResponsiveActionSheet>
    )
}

export function SelectItem({
    children,
    ...props
}: React.ComponentProps<typeof Coss.SelectItem>) {
    return useContext(MobileSelect) ? (
        <Primitive.Item
            {...props}
            nativeButton={props.nativeButton ?? props.render == null}
            render={
                props.render ??
                ((itemProps, itemState) => (
                    // The selected row shows the ghost button's pressed (hover) background.
                    <MobileSheetButton
                        {...itemProps}
                        data-pressed={itemState.selected ? '' : undefined}
                    />
                ))
            }
        >
            <Primitive.ItemText className="flex-1">
                {children}
            </Primitive.ItemText>
            <Primitive.ItemIndicator>
                <CheckIcon size={20} className="shrink-0" />
            </Primitive.ItemIndicator>
        </Primitive.Item>
    ) : (
        <Coss.SelectItem {...props}>{children}</Coss.SelectItem>
    )
}

export {
    SelectButton,
    SelectValue,
    SelectGroup,
    SelectGroupLabel,
    SelectLabel,
    SelectSeparator,
    SelectPrimitive,
    selectTriggerVariants,
} from '@/features/core/ui/coss/select'
export { SelectPopup as SelectContent }
