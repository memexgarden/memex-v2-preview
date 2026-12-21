import {
    Drawer,
    DrawerPopup,
    DrawerHeader,
    DrawerTitle,
    DrawerPanel,
} from '@/features/core/ui/coss/drawer'
import { KeepAliveActivity } from '@/features/core/ui/components/keep-alive-activity'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { isNativeAppShell } from '@/features/core/ui/device-info'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type {
    ComponentProps,
    CSSProperties,
    ReactElement,
    ReactNode,
} from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { useFrontendApp } from '@/features/core/ui'
import { MobileBottomSheetLogic } from './logic'

import type { OverlaySurface } from '@/features/core/ui/components/overlay'

export interface MobileBottomSheetPortalProps {
    portalContainer: Element | DocumentFragment
    /**
     * For an owner that keeps the sheet mounted: whether it is open. Without
     * it, the sheet is open while it is mounted.
     */
    isOpen?: boolean
    /** Captured before a deferred open or a WebView handoff. */
    triggerViewportY?: number | null
    /** Keeps the content mounted while the sheet is closed, so it keeps its state. */
    keepMounted?: boolean
    /**
     * With `isOpen`: mounts the content on the first open and keeps its state
     * in a hidden Activity while the sheet is closed.
     */
    keepAlive?: boolean
    style?: CSSProperties
    panelHeight?: string
    zIndex?: number
    title?: ReactNode
    /** Controls at the end of the title row, such as the sheet's main action. */
    headerActions?: ReactNode
    ariaLabel?: string
    documentSurface?: OverlaySurface
    containHostPageEvents?: boolean
    /** 'parts': the children are coss drawer parts, with their own padding and scrolling. */
    contentVariant?: 'actions' | 'content' | 'parts'
    /** The element that the sheet renders as, such as a form around its parts. */
    render?: ReactElement
    bodyPadding?: 'default' | 'none'
    /** False: the sheet itself does not scroll; its content fills the space under the bar. */
    scrollable?: boolean
    panelTestId?: string
    panelInteractiveDataAttribute?: string
    /** The element the sheet focuses when it opens; the drawer's default otherwise. */
    initialFocus?: ComponentProps<typeof DrawerPopup>['initialFocus']
    onClose?: () => void
    shouldClose?: () => boolean
    children: ReactNode
}
/** The coss `Drawer` as a bottom sheet: stock backdrop, slide-in and swipe-to-dismiss, with an optional title row. */
export const MobileBottomSheetPortal = (
    props: MobileBottomSheetPortalProps,
) => {
    const { pointerTracking } = useFrontendApp().services
    const { logic, state } = useLogic({
        LogicClass: MobileBottomSheetLogic,
        deps: { pointerTracking },
        inputs: {
            onClose: props.onClose,
            isOpen: props.isOpen,
            triggerViewportY: props.triggerViewportY,
        },
    })
    const overlay = useOverlay({
        kind: 'drawer',
        isOpen: props.isOpen,
        portalContainer: props.portalContainer as HTMLElement | ShadowRoot,
        documentSurface: props.documentSurface,
        containHostPageEvents: props.containHostPageEvents,
        onClose: logic.requestClose,
        shouldClose: props.shouldClose,
        deferClose: true,
        closeOnFocusOut: false,
        zIndex: props.zIndex,
    })
    return (
        <Drawer
            position={state.position}
            {...overlay.rootProps}
            open={overlay.rootProps.open && state.isOpen}
            onOpenChangeComplete={logic.handleOpenChangeComplete}
            {...overlay.modalProps}
        >
            <DrawerPopup
                {...overlay.popupProps}
                {...overlay.focusProps}
                initialFocus={props.initialFocus}
                portalProps={
                    props.keepMounted || (props.keepAlive && state.hasOpened)
                        ? { ...overlay.portalProps, keepMounted: true }
                        : overlay.portalProps
                }
                showBar
                render={props.render}
                aria-label={
                    props.ariaLabel ??
                    (props.contentVariant === 'parts'
                        ? undefined
                        : 'Memex bottom sheet')
                }
                data-memex-overlay="true"
                data-overlay-id={overlay.overlayId}
                data-testid={props.panelTestId}
                data-result-card-interactive={
                    props.panelInteractiveDataAttribute
                }
                className={'mx-auto max-w-150'}
                style={{
                    height: props.panelHeight,
                    maxHeight: props.panelHeight ?? 'min(86vh, 760px)',
                    // The stock drawer padding, with the Android navigation bar the
                    // native shell measured in place of the web view's bottom inset.
                    ...(isNativeAppShell() && state.position === 'bottom'
                        ? {
                              paddingBottom:
                                  'max(var(--drawer-keyboard-inset, 0px), var(--memex-native-safe-area-inset-bottom, 0px))',
                          }
                        : {}),
                    // A top sheet clears the status bar and notch.
                    ...(state.position === 'top'
                        ? { paddingTop: 'env(safe-area-inset-top, 0px)' }
                        : {}),
                    ...props.style,
                }}
            >
                {props.title != null && (
                    <DrawerHeader
                        className={'flex flex-row items-center justify-between'}
                    >
                        <DrawerTitle>{props.title}</DrawerTitle>
                        {props.headerActions}
                    </DrawerHeader>
                )}
                {props.contentVariant === 'parts' ? (
                    props.children
                ) : (
                    <DrawerPanel
                        scrollable={props.scrollable ?? true}
                        className={cn(
                            props.scrollable === false &&
                                'relative flex-1 min-h-0',
                            (props.bodyPadding ?? 'none') === 'none' && 'p-0',
                        )}
                    >
                        {!props.keepAlive ? (
                            props.children
                        ) : state.hasOpened ? (
                            <KeepAliveActivity hidden={state.isContentHidden}>
                                {props.children}
                            </KeepAliveActivity>
                        ) : null}
                    </DrawerPanel>
                )}
            </DrawerPopup>
        </Drawer>
    )
}
