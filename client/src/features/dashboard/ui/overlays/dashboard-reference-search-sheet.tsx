import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import DashboardMobileSheet from '../dashboard-mobile-sheet'
import type { DashboardReferenceSearchProps } from './dashboard-reference-search-overlay'

/** Reference search shown as a mobile bottom sheet on single-route layouts. */
export function DashboardReferenceSearchMobileSheet(
    props: DashboardReferenceSearchProps & {
        portalContainer: HTMLElement | null
    },
) {
    const { ReferenceSearchOverlaySurface } = useUICapabilities().search
    if (props.request == null) {
        return null
    }
    return (
        <DashboardMobileSheet
            isOpen
            title="Add references"
            ariaLabel="Search"
            portalContainer={props.portalContainer}
            panelHeight="90vh"
            bodyPadding="none"
            onClose={props.onClose}
        >
            <ReferenceSearchOverlaySurface
                request={props.request}
                dashboardOrientation={props.dashboardOrientation}
                dashboardViewType={props.dashboardViewType}
                dashboardViewportWidth={props.dashboardViewportWidth}
                onClose={props.onClose}
            />
        </DashboardMobileSheet>
    )
}
