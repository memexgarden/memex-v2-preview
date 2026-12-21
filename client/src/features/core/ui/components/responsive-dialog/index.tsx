import {
    createContext,
    useContext,
    type ComponentProps,
    type ReactElement,
    type ReactNode,
} from 'react'
import * as Coss from '@/features/core/ui/coss/dialog'
import {
    DrawerDescription,
    DrawerFooter,
    DrawerHeader,
    DrawerPanel,
    DrawerTitle,
} from '@/features/core/ui/coss/drawer'
import {
    MobileBottomSheetPortal,
    type MobileBottomSheetPortalProps,
} from '@/features/mobile-bottom-sheet'
import { useOverlay, type OverlayBindingOptions } from '../overlay'
import { useOverlayEnvironment } from '../overlay/context'
import { resolveOverlayPortalContainer } from '../overlay/environment'
import { useMenuIsMobile } from '../responsive-menu/surface'

type SheetBinding = Pick<
    MobileBottomSheetPortalProps,
    'isOpen' | 'onClose' | 'shouldClose'
>

const PhoneSheet = createContext<SheetBinding | null>(null)

/**
 * Binds a dialog that is a bottom sheet on phones. Keep the owner mounted while
 * the dialog is closed, so that the sheet can slide out.
 */
export function useResponsiveDialog(
    options: Omit<OverlayBindingOptions, 'kind' | 'isOpen'> & {
        isOpen: boolean
        onClose: () => void
    },
) {
    const isPhone = useMenuIsMobile()
    // On phones the sheet registers its own overlay, so this binding stays closed.
    const overlay = useOverlay({
        ...options,
        kind: 'dialog',
        isOpen: options.isOpen && !isPhone,
    })
    const sheet: SheetBinding | null = isPhone
        ? {
              isOpen: options.isOpen,
              onClose: options.onClose,
              shouldClose: options.shouldClose,
          }
        : null
    return {
        rootProps: { ...overlay.rootProps, ...overlay.modalProps, sheet },
        popupProps: {
            ...overlay.popupProps,
            ...overlay.focusProps,
            portalProps: overlay.portalProps,
        },
    }
}

export function Dialog({
    sheet,
    children,
    ...props
}: ReturnType<typeof useResponsiveDialog>['rootProps'] & {
    children: ReactNode
}) {
    return (
        <PhoneSheet.Provider value={sheet}>
            {sheet ? (
                children
            ) : (
                <Coss.Dialog {...props}>{children}</Coss.Dialog>
            )}
        </PhoneSheet.Provider>
    )
}

/**
 * On phones the sheet sets its own size and closes by swipe or backdrop:
 * `className` and `showCloseButton` are for the desktop dialog.
 */
export function DialogPopup(
    props: Omit<ComponentProps<typeof Coss.DialogPopup>, 'render'> & {
        render?: ReactElement
    },
) {
    const sheet = useContext(PhoneSheet)
    const anchor = useOverlayEnvironment()
    if (!sheet) {
        // The stock phone look of this popup resembles a sheet but is not one.
        return <Coss.DialogPopup bottomStickOnMobile={false} {...props} />
    }
    const portalContainer = resolveOverlayPortalContainer({}, anchor)
    if (!portalContainer) return null
    return (
        <MobileBottomSheetPortal
            {...sheet}
            portalContainer={portalContainer}
            // Only a sheet at the bottom makes room for the keyboard.
            triggerViewportY={null}
            contentVariant="parts"
            render={props.render}
            ariaLabel={props['aria-label']}
            initialFocus={props.initialFocus}
        >
            {props.children}
        </MobileBottomSheetPortal>
    )
}

export function DialogHeader(props: ComponentProps<typeof Coss.DialogHeader>) {
    return useContext(PhoneSheet) ? (
        <DrawerHeader {...props} />
    ) : (
        <Coss.DialogHeader {...props} />
    )
}

export function DialogTitle(props: ComponentProps<typeof Coss.DialogTitle>) {
    return useContext(PhoneSheet) ? (
        <DrawerTitle {...props} />
    ) : (
        <Coss.DialogTitle {...props} />
    )
}

export function DialogDescription(
    props: ComponentProps<typeof Coss.DialogDescription>,
) {
    return useContext(PhoneSheet) ? (
        <DrawerDescription {...props} />
    ) : (
        <Coss.DialogDescription {...props} />
    )
}

export function DialogPanel(props: ComponentProps<typeof Coss.DialogPanel>) {
    return useContext(PhoneSheet) ? (
        <DrawerPanel {...props} />
    ) : (
        <Coss.DialogPanel {...props} />
    )
}

export function DialogFooter(props: ComponentProps<typeof Coss.DialogFooter>) {
    return useContext(PhoneSheet) ? (
        <DrawerFooter {...props} />
    ) : (
        <Coss.DialogFooter {...props} />
    )
}
