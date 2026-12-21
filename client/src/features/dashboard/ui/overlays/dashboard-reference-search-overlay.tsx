import { type ComponentProps } from 'react'
import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import type { DashboardInnerProps } from '../../types'
import type {
    DashboardOrientation,
    DashboardViewType,
} from '../../utils/get-dashboard-view-state'

type ReferenceSearchOverlaySurfaceProps = ComponentProps<
    ReturnType<
        typeof useUICapabilities
    >['search']['ReferenceSearchOverlaySurface']
>

export type DashboardReferenceSearchProps = {
    request: ReferenceSearchOverlaySurfaceProps['request'] | null
    dashboardOrientation: DashboardOrientation
    dashboardViewType: DashboardViewType
    dashboardViewportWidth: number
    onClose: () => void
}

/** Reference search shown as a dialog on wide layouts. */
export function DashboardReferenceSearchDialog(
    props: DashboardReferenceSearchProps & {
        dashboardProps: DashboardInnerProps
    },
) {
    const { ReferenceSearchOverlaySurface } = useUICapabilities().search
    const dashboardDialog5 = useOverlay({
        kind: 'dialog',
        isOpen: props.request != null,
        onClose: props.onClose,
        portalContainer: props.dashboardProps.portalRoot ?? undefined,
    })
    if (props.request == null) {
        return null
    }
    return (
        <Dialog
            {...dashboardDialog5.rootProps}
            {...dashboardDialog5.modalProps}
        >
            <DialogPopup
                portalProps={dashboardDialog5.portalProps}
                {...dashboardDialog5.popupProps}
                {...dashboardDialog5.focusProps}
                showCloseButton={false}
                bottomStickOnMobile={true}
                className="max-w-6xl"
            >
                <div className="flex h-190 max-h-full w-full min-h-0 min-w-0 overflow-hidden max-md:h-full">
                    <ReferenceSearchOverlaySurface
                        request={props.request}
                        dashboardOrientation={props.dashboardOrientation}
                        dashboardViewType={props.dashboardViewType}
                        dashboardViewportWidth={props.dashboardViewportWidth}
                        onClose={props.onClose}
                    />
                </div>
            </DialogPopup>
        </Dialog>
    )
}
