import { type Ref } from 'react'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { useOverlay } from '@/features/core/ui/components/overlay'
import type { SettingsComponentHandle } from '@/features/settings/types'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import { DASHBOARD_MODAL_OVERLAY_Z_INDEX } from '../../utils/dashboard-layout-constants'
import { getOverlayMeta } from '../../utils/dashboard-overlay-meta'
import { DashboardSettingsOverlayBody } from '../dashboard-settings-overlay-body'
import DashboardMobileSheet from '../dashboard-mobile-sheet'

/**
 * Renders the dashboard Settings dialog (or mobile bottom sheet) directly using
 * the shared coss Dialog shell, without going through DashboardRouteOverlays or
 * pulling in notes/editor/animation bundles.
 */
export function DashboardSettingsOverlay(props: {
    dashboardContext: DashboardDisplayContext
    shadowRoot?: ShadowRoot
    shouldUseSettingsSheet: boolean
    portalContainer: HTMLElement | null
    settingsHandleHolder: Ref<SettingsComponentHandle>
    settingsSearchQuery: string | undefined
    settingsInitialRoute: 'main' | 'billing' | undefined
    onClose: () => void
    shouldClose: () => boolean
}) {
    const { settingsHandleHolder } = props
    const { ariaLabel } = getOverlayMeta('settings')
    const dialogOverlay = useOverlay({
        kind: 'dialog',
        isOpen: !props.shouldUseSettingsSheet,
        onClose: props.onClose,
        shouldClose: () => props.shouldClose() !== false,
        closeOnClickOutside: true,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: false,
        portalContainer: props.shadowRoot,
        documentSurface: undefined,
        zIndex:
            props.dashboardContext === 'sidebar'
                ? undefined
                : DASHBOARD_MODAL_OVERLAY_Z_INDEX,
    })

    const body = (
        <DashboardSettingsOverlayBody
            ref={settingsHandleHolder}
            searchQuery={props.settingsSearchQuery}
            initialRoute={props.settingsInitialRoute}
            onClose={props.shouldUseSettingsSheet ? undefined : props.onClose}
        />
    )

    if (props.shouldUseSettingsSheet) {
        return (
            <DashboardMobileSheet
                isOpen
                ariaLabel={ariaLabel}
                portalContainer={props.portalContainer}
                panelHeight="95vh"
                bodyPadding="none"
                onClose={props.onClose}
                shouldClose={props.shouldClose}
            >
                {body}
            </DashboardMobileSheet>
        )
    }

    return (
        <Dialog {...dialogOverlay.rootProps} modal={dialogOverlay.modal}>
            <DialogPopup
                {...dialogOverlay.popupProps}
                {...dialogOverlay.focusProps}
                portalProps={dialogOverlay.portalProps}
                aria-label={ariaLabel}
                showCloseButton={false}
                closeProps={{
                    'aria-label': `Close ${ariaLabel.toLowerCase()}`,
                }}
                className="h-184 max-h-full max-w-6xl max-sm:h-full"
            >
                <div
                    data-dashboard-overlay="true"
                    className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl max-sm:rounded-none"
                >
                    {body}
                </div>
            </DialogPopup>
        </Dialog>
    )
}
