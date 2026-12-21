import { getPreservedMobileViewerSearch } from '../open-in-viewer'
import type { ContentViewerPageInputs } from './page-model'
export function goBack(
    inputs: ContentViewerPageInputs,
    isMobilePhone: boolean,
): void {
    const { onLastBack, navigate } = inputs
    if (onLastBack) {
        onLastBack()
        return
    }

    const dashboardHref = `/dashboard${getPreservedMobileViewerSearch(
        typeof window === 'undefined' ? '' : window.location.search,
    )}`
    navigate(dashboardHref, {
        replace: shouldReplaceMobileViewerBackWithDashboard(isMobilePhone),
    })
}

function shouldReplaceMobileViewerBackWithDashboard(
    isMobilePhone: boolean,
): boolean {
    if (!isMobilePhone || typeof window === 'undefined') {
        return false
    }

    const historyState = window.history.state as
        | { idx?: unknown }
        | null
        | undefined
    return typeof historyState?.idx !== 'number' || historyState.idx <= 0
}
