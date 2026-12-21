import type { DashboardDisplayContext } from '../../action-bar/layout'
import { getMobileQueryParams } from '../../utils/dashboard-mobile-app-display'
import type { DashboardOverlayType } from '../../utils/dashboard-overlay-meta'
import type { BrowserDeviceInfo } from '@/features/ui-environment/device-info'
import type { DashboardState } from '../dashboard-logic'
import type { DashboardInnerProps } from '../../types'
import type { DashboardStackRoute } from '../../utils/dashboard-route-url'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'

export type DashboardRouteVisibilityParams = {
    dashboardContext: DashboardDisplayContext
    props: DashboardInnerProps
    state: Readonly<DashboardState>
    activeSidebarRoute: DashboardStackRoute | null
    shouldUseSingleRouteLayout: boolean
    shouldForceNotesRoutePresentation: boolean
    deviceInfo: BrowserDeviceInfo
    isSettingsOverlayRequested: boolean
    transcriptContent: ReaderSidebarContent | undefined
    currentContentEntityId: string | undefined
}

export function getDashboardRouteVisibility(
    params: DashboardRouteVisibilityParams,
) {
    const {
        dashboardContext,
        props,
        state,
        activeSidebarRoute,
        shouldUseSingleRouteLayout,
        shouldForceNotesRoutePresentation,
        deviceInfo,
        isSettingsOverlayRequested,
        transcriptContent,
        currentContentEntityId,
    } = params
    const shouldPreserveHiddenSidebarRoutes = dashboardContext === 'sidebar'
    const isSidebarRouteSurfaceVisible =
        dashboardContext !== 'sidebar' || props.isSidebarRouteVisible !== false
    const legalPageQuery =
        typeof window !== 'undefined'
            ? getMobileQueryParams(window.location.search)
            : ''
    const selectedNotesContentId =
        state.selectedContentId ?? currentContentEntityId
    const visibleActiveRoute =
        dashboardContext === 'sidebar'
            ? isSidebarRouteSurfaceVisible
                ? activeSidebarRoute
                : null
            : state.activeRoute
    const shouldRenderNotesAsRoute =
        (dashboardContext === 'sidebar' ||
            shouldUseSingleRouteLayout ||
            shouldForceNotesRoutePresentation) &&
        state.showNotes &&
        visibleActiveRoute === 'notes'
    // On a narrow dashboard the notes route shows as a bottom sheet over the column underneath.
    const shouldRenderNotesAsSheet =
        shouldRenderNotesAsRoute &&
        shouldUseSingleRouteLayout &&
        dashboardContext !== 'sidebar' &&
        selectedNotesContentId != null
    const canConsumeDashboardBack =
        deviceInfo.isMobileAppWebView &&
        dashboardContext !== 'sidebar' &&
        shouldUseSingleRouteLayout &&
        shouldRenderNotesAsRoute &&
        selectedNotesContentId != null
    const shouldUseDashboardSettingsOverlaySheet =
        shouldUseSingleRouteLayout && dashboardContext !== 'sidebar'
    const shouldRenderSettingsAsMobileOverlay =
        state.showSettings &&
        shouldUseDashboardSettingsOverlaySheet &&
        (isSettingsOverlayRequested || visibleActiveRoute === 'settings')
    const shouldRenderTranscriptAsRoute =
        (dashboardContext === 'sidebar' || shouldUseSingleRouteLayout) &&
        visibleActiveRoute === 'transcript'
    const shouldShowSettingsOverlay =
        state.showSettings &&
        (!shouldUseDashboardSettingsOverlaySheet ||
            shouldRenderSettingsAsMobileOverlay)
    const shouldShowDashboardSidebar =
        dashboardContext === 'sidebar' || !shouldUseSingleRouteLayout
    const activeOverlayType: DashboardOverlayType | null =
        shouldShowSettingsOverlay
            ? 'settings'
            : !shouldUseSingleRouteLayout &&
                dashboardContext !== 'sidebar' &&
                state.activeRoute === 'transcript' &&
                transcriptContent != null
              ? 'transcript'
              : !shouldUseSingleRouteLayout &&
                  dashboardContext !== 'sidebar' &&
                  !shouldRenderNotesAsRoute &&
                  state.showNotes &&
                  state.selectedContentId != null
                ? 'notes'
                : null
    const selectedOverlayTitleContentId =
        state.notesContentStack[0] ?? selectedNotesContentId
    return {
        selectedOverlayTitleContentId,
        shouldPreserveHiddenSidebarRoutes,
        isSidebarRouteSurfaceVisible,
        shouldUseDashboardSettingsOverlaySheet,
        visibleActiveRoute,
        shouldRenderSettingsAsMobileOverlay,
        shouldShowDashboardSidebar,
        selectedNotesContentId,
        shouldRenderNotesAsRoute,
        shouldRenderNotesAsSheet,
        shouldRenderTranscriptAsRoute,
        activeOverlayType,
        canConsumeDashboardBack,
        legalPageQuery,
    }
}

export type DashboardRouteVisibilityResult = ReturnType<
    typeof getDashboardRouteVisibility
>
