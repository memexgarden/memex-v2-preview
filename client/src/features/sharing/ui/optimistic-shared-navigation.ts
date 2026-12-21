import type { VisitedSharedLinkListItem } from '@app/common/features/sharing/types'

export const OPTIMISTIC_SHARED_NAV_EVENT_NAME = 'memex:optimistic-shared-nav'

export type OptimisticSharedNavigationDetail = {
    token?: string
    optimisticVisitedLink?: VisitedSharedLinkListItem | null
}

export function dispatchOptimisticSharedNavigation(
    detail: OptimisticSharedNavigationDetail,
): void {
    if (typeof window === 'undefined') {
        return
    }

    window.dispatchEvent(
        new CustomEvent<OptimisticSharedNavigationDetail>(
            OPTIMISTIC_SHARED_NAV_EVENT_NAME,
            { detail },
        ),
    )
}
