import { useSyncExternalStore } from 'react'
import type * as React from 'react'
import { useOverlay, type OverlayBindingOptions } from '../overlay'
import { useOverlayEnvironment } from '../overlay/context'
import { resolveOverlayPortalContainer } from '../overlay/environment'
import { DrawerMenu } from '@/features/core/ui/coss/drawer'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet/lazy'
import {
    getBrowserDeviceInfoSnapshot,
    subscribeToBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { getDashboardViewState } from '@/utils/dashboard-view-state'

export function useMenuIsMobile(override?: boolean) {
    const deviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getBrowserDeviceInfoSnapshot,
    )
    return (
        override ??
        getDashboardViewState({
            deviceInfo,
            forceMobile: false,
            viewportWidth: deviceInfo.viewportWidth,
            viewportHeight: deviceInfo.viewportHeight,
        }).viewType === 'mobilePhone'
    )
}

export function useResponsiveOverlay({
    viewType,
    sheetPortalContainer,
    onSheetClose,
    onOpenChange,
    ...options
}: OverlayBindingOptions & {
    kind: 'menu' | 'select'
    viewType?: ReturnType<typeof getDashboardViewState>['viewType']
    sheetPortalContainer?: OverlayBindingOptions['portalContainer']
    onSheetClose?: () => void
    onOpenChange?: (open: boolean) => void
}) {
    const isMobile = useMenuIsMobile(
        viewType == null ? undefined : viewType === 'mobilePhone',
    )
    // On phones the sheet opens on a tap: load its code now, so the first open renders it at once.
    if (isMobile) void MobileBottomSheetPortal.preload()
    // Resolve the portal in both modes. Only the drawer registers on phones.
    const overlay = useOverlay({
        ...options,
        portalContainer: sheetPortalContainer ?? options.portalContainer,
        isOpen: isMobile ? false : options.isOpen,
        onSurfaceElementChange: isMobile
            ? undefined
            : options.onSurfaceElementChange,
    })
    const closeSheet = onSheetClose ?? options.onClose
    const changeSheetOpen: typeof overlay.rootProps.onOpenChange = (
        open,
        details,
    ) => {
        const notify = onOpenChange ?? (open ? undefined : closeSheet)
        return !open && options.shouldClose?.() === false
            ? details.cancel()
            : notify?.(open)
    }
    const changePopupOpen: typeof overlay.rootProps.onOpenChange = (
        open,
        details,
    ) => {
        overlay.rootProps.onOpenChange(open, details)
        onOpenChange?.(open)
    }
    return {
        ...overlay,
        rootProps: {
            ...overlay.rootProps,
            isMobile,
            open: isMobile ? (options.isOpen ?? true) : overlay.rootProps.open,
            onOpenChange: isMobile
                ? changeSheetOpen
                : onOpenChange
                  ? changePopupOpen
                  : overlay.rootProps.onOpenChange,
        },
        // On phones the sheet reports its surface, since the binding stays closed.
        popupProps: isMobile
            ? {
                  ...overlay.popupProps,
                  ref: undefined,
                  onSurfaceElementChange: options.onSurfaceElementChange,
              }
            : overlay.popupProps,
    }
}

export interface ResponsiveSurfaceProps {
    portalContainer?: Element | DocumentFragment | null
    onSurfaceElementChange?: (element: HTMLElement | null) => void
}

export function desktopPortalContainer(
    container: ResponsiveSurfaceProps['portalContainer'],
) {
    if (
        container &&
        ('host' in container ||
            ('namespaceURI' in container &&
                container.namespaceURI === 'http://www.w3.org/1999/xhtml'))
    ) {
        return container as HTMLElement | ShadowRoot
    }
    return undefined
}

/** The popup's `data-*` attributes, so code that finds the popup by them still does on phones. */
export function dataAttributes(props: object): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(props).filter(([key]) => key.startsWith('data-')),
    )
}

export function reportSurface(
    element: HTMLElement | null,
    ref: React.Ref<HTMLElement> | undefined,
    onSurfaceElementChange: ResponsiveSurfaceProps['onSurfaceElementChange'],
    isSheet: boolean,
) {
    if (typeof ref === 'function') ref(element)
    else if (ref) ref.current = element
    onSurfaceElementChange?.(
        isSheet
            ? (element?.closest<HTMLElement>('[data-memex-overlay]') ?? null)
            : element,
    )
}

export function ResponsiveActionSheet({
    portalContainer,
    ariaLabel,
    onClose,
    children,
}: ResponsiveSurfaceProps & {
    ariaLabel?: string
    onClose: () => void
    children: React.ReactNode
}) {
    const anchor = useOverlayEnvironment()
    const container =
        portalContainer ?? resolveOverlayPortalContainer({}, anchor)
    if (!container) return null
    return (
        <MobileBottomSheetPortal
            portalContainer={container}
            ariaLabel={ariaLabel}
            contentVariant="actions"
            bodyPadding="default"
            onClose={onClose}
        >
            <DrawerMenu>{children}</DrawerMenu>
        </MobileBottomSheetPortal>
    )
}
