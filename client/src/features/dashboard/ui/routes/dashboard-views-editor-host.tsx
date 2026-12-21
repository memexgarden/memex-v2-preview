import { Suspense } from 'react'
import type { ViewsRouteOpenRequest } from '@/features/views/types'
import type { DashboardInnerProps } from '../../types'

type DashboardViewsEditorHostProps = {
    dashboardProps: DashboardInnerProps
    openRequest: ViewsRouteOpenRequest | null
    onOpenRequestHandled: (request: ViewsRouteOpenRequest) => void
}

/**
 * Hosts the view create, edit, share and auto-tag dialogs. It renders no page
 * of its own: the dialogs open from the search sidebar's Views list.
 */
export function DashboardViewsEditorHost(props: DashboardViewsEditorHostProps) {
    const { ViewsRoute } = props.dashboardProps.uiCapabilities.dashboard
    return (
        <Suspense fallback={null}>
            <ViewsRoute
                {...props.dashboardProps}
                portalRoot={props.dashboardProps.portalRoot}
                openRequest={props.openRequest}
                onOpenRequestHandled={props.onOpenRequestHandled}
            />
        </Suspense>
    )
}
