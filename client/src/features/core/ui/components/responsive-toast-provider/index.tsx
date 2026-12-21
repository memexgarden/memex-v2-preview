import type { ReactNode } from 'react'
import type { ToastPosition } from '@/features/core/ui/coss/toast'
import { StackedToastProvider } from '@/features/core/ui/registry/toast/stacked-toast-provider'
import { useIsMobile } from '@/features/core/ui/coss/use-media-query'

/**
 * Stacked coss toasts (title, description and action in one column) for one page: from the top centre on phones and at the
 * bottom right elsewhere (or `desktopPosition`). Mount one per page; every `toastManager` toast on
 * that page shows here. It needs no app context, so it can wrap a whole root.
 */
export function ResponsiveToastProvider({
    portalContainer,
    desktopPosition = 'bottom-right',
    children,
}: {
    /** The portal target of an injected UI, such as its shadow root's portal root. */
    portalContainer?: HTMLElement
    /** Where toasts show on wider screens, clear of UI pinned to a page edge. */
    desktopPosition?: ToastPosition
    children: ReactNode
}) {
    const isMobile = useIsMobile()
    return (
        <StackedToastProvider
            position={isMobile ? 'top-center' : desktopPosition}
            portalProps={{
                container: portalContainer,
                className: 'wrap-anywhere',
            }}
        >
            {children}
        </StackedToastProvider>
    )
}
