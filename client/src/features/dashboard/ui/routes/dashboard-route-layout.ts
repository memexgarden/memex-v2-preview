import type { DashboardRoute } from '@/ui-scripts/types'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import type { ColumnType, DashboardState } from '../dashboard-logic'
import {
    getDashboardActionModeColumn,
    getDashboardSurfaceStackWidths,
} from '../../utils/dashboard-initial-layout'
import type { DashboardActionMode } from '../../utils/dashboard-overlay-meta'
import {
    type DashboardStackRoute,
    isDashboardColumnStackRoute,
} from '../../utils/dashboard-route-url'
import type { DashboardSurfacePlacement } from './dashboard-surface-pane'

export function ignoreSearchFiltersToggle(_isOpen: boolean): void {}

export function getDashboardRouteLayout(params: {
    askSearchMode: DashboardActionMode
    secondaryColumn: ColumnType | null
    state: Readonly<DashboardState>
    dashboardContext: DashboardDisplayContext
    isMobilePhone: boolean
    viewportWidth: number
}) {
    const { askSearchMode, secondaryColumn, state } = params
    const focusedColumn = getDashboardActionModeColumn(askSearchMode)
    const shouldForceActiveSidebarOverlay =
        params.dashboardContext === 'sidebar'
    const effectiveActiveSidebarMode = shouldForceActiveSidebarOverlay
        ? 'overlay'
        : state.activeSidebarMode
    const effectiveIsActiveSidebarDockedInline =
        !shouldForceActiveSidebarOverlay && state.activeSidebarMode === 'locked'
    const { availableSurfaceStackWidth, sideColumnWidth } =
        getDashboardSurfaceStackWidths({
            isMobilePhone: params.isMobilePhone,
            isActiveSidebarDockedInline: effectiveIsActiveSidebarDockedInline,
            activeSidebarIsOpen: state.activeSidebarIsOpen,
            activeSidebarWidth: state.activeSidebarWidth,
            aiChatWidth: state.aiChatWidth,
            viewportWidth: params.viewportWidth,
        })
    const activeActionModes: DashboardActionMode[] =
        secondaryColumn == null ? [askSearchMode] : ['search', 'ask']
    return {
        availableSurfaceStackWidth,
        sideColumnWidth,
        effectiveActiveSidebarMode,
        shouldForceActiveSidebarOverlay,
        focusedColumn,
        activeActionModes,
        effectiveIsActiveSidebarDockedInline,
    }
}

export function getDashboardSurfacePlacement(
    route: DashboardStackRoute,
    params: {
        dashboardContext: DashboardDisplayContext
        visibleActiveRoute: DashboardRoute | DashboardStackRoute | null
        shouldUseSingleRouteLayout: boolean
        shouldRenderSettingsAsMobileOverlay: boolean
        shouldRenderNotesAsSheet: boolean
        primaryColumn: ColumnType
        secondaryColumn: ColumnType | null
    },
): DashboardSurfacePlacement {
    const { visibleActiveRoute, primaryColumn, secondaryColumn } = params
    if (
        params.dashboardContext === 'sidebar' ||
        !isDashboardColumnStackRoute(route)
    ) {
        return visibleActiveRoute === route ? 'single' : 'hidden'
    }
    if (
        params.shouldUseSingleRouteLayout &&
        visibleActiveRoute !== route &&
        !(route === 'search' && params.shouldRenderSettingsAsMobileOverlay) &&
        !(route === primaryColumn && params.shouldRenderNotesAsSheet)
    ) {
        return 'hidden'
    }
    if (secondaryColumn != null && route === secondaryColumn) {
        return 'secondary'
    }
    if (route === primaryColumn) {
        return secondaryColumn == null ? 'single' : 'primary'
    }
    return 'hidden'
}

export function getDashboardColumnSidebarTarget(
    type: ColumnType,
    params: {
        shouldShowDashboardSidebar: boolean
        activeRoute: DashboardRoute
        primaryColumn: ColumnType
        secondaryColumn: ColumnType | null
        focusedColumn: ColumnType
    },
): 'secondary' | 'shared' | null {
    const { secondaryColumn } = params
    if (!params.shouldShowDashboardSidebar) {
        return null
    }
    if (secondaryColumn != null && type === secondaryColumn) {
        return 'secondary'
    }
    const sharedSidebarColumn =
        secondaryColumn == null ? params.focusedColumn : params.primaryColumn
    return type === sharedSidebarColumn ? 'shared' : null
}
