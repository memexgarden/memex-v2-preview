import { LocalStorageServiceInterface } from '@/features/local-storage/services/types'
import { type DashboardViewType } from './get-dashboard-view-state'
import { type DashboardRouteStateCache } from '../state-cache'
import {
    type DashboardInitialActiveSidebarState,
    type PersistedDashboardSurfaceLayoutState,
    ColumnType,
    getDefaultDashboardSurfaceLayoutState,
    DASHBOARD_ACTIVE_SIDEBAR_STORAGE_KEY,
    DASHBOARD_ACTIVE_SIDEBAR_MODE_STORAGE_KEY,
    DASHBOARD_SURFACE_LAYOUT_STORAGE_KEY,
    resolvePersistedDashboardActiveSidebarMode,
    resolvePersistedDashboardActiveSidebarState,
    resolvePersistedDashboardSurfaceLayoutState,
} from '../ui/dashboard-logic'
import type { ExtUIContextType, DashboardRoute } from '@/ui-scripts/types'
import {
    DASHBOARD_ACTION_BAR_WIDTH,
    DASHBOARD_SIDE_COLUMN_MIN_WIDTH,
    DASHBOARD_PRIMARY_COLUMN_MIN_WIDTH,
    DASHBOARD_SIDE_COLUMN_DEFAULT_WIDTH,
} from './dashboard-layout-constants'
import { type DashboardActionMode } from './dashboard-overlay-meta'
import type { DashboardPageLocalStorage } from '../storage/page-local-storage'

export function getDashboardViewportSize(params: {
    deviceInfo: ExtUIContextType['globalState']['deviceInfo']
    previewViewportWidth?: number
    previewViewportHeight?: number
}): {
    width: number
    height: number
} {
    return {
        height:
            params.previewViewportHeight ?? params.deviceInfo.viewportHeight,
        width: params.previewViewportWidth ?? params.deviceInfo.viewportWidth,
    }
}
export function getInitialDashboardSearchContainerWidth(params: {
    activeSidebarState: DashboardInitialActiveSidebarState
    dashboardViewType: DashboardViewType
    viewportWidth: number
}): number {
    const actionBarWidth =
        params.dashboardViewType === 'mobilePhone'
            ? 0
            : DASHBOARD_ACTION_BAR_WIDTH
    const lockedSidebarWidth =
        params.dashboardViewType === 'mobilePhone' ||
        !params.activeSidebarState.activeSidebarIsOpen ||
        params.activeSidebarState.activeSidebarMode !== 'locked'
            ? 0
            : params.activeSidebarState.activeSidebarWidth
    return Math.max(
        0,
        params.viewportWidth - actionBarWidth - lockedSidebarWidth,
    )
}
export function getDashboardActionModeColumn(
    mode: DashboardActionMode,
): ColumnType {
    return mode === 'ask' ? 'agent-chat' : 'search'
}
export function getDashboardColumnActionMode(
    type: ColumnType,
): DashboardActionMode {
    return type === 'agent-chat' ? 'ask' : 'search'
}
export function clampDashboardSideColumnWidth(params: {
    requestedWidth: number
    availableWidth: number
}): number {
    const maxWidth = Math.max(
        DASHBOARD_SIDE_COLUMN_MIN_WIDTH,
        params.availableWidth - DASHBOARD_PRIMARY_COLUMN_MIN_WIDTH,
    )
    return Math.min(
        maxWidth,
        Math.max(DASHBOARD_SIDE_COLUMN_MIN_WIDTH, params.requestedWidth),
    )
}
export function getDashboardSurfaceStackWidths(params: {
    isMobilePhone: boolean
    isActiveSidebarDockedInline: boolean
    activeSidebarIsOpen: boolean
    activeSidebarWidth: number
    aiChatWidth: number
    viewportWidth: number
}): { availableSurfaceStackWidth: number; sideColumnWidth: number } {
    const actionBarWidth = params.isMobilePhone ? 0 : DASHBOARD_ACTION_BAR_WIDTH
    const lockedSidebarWidth =
        !params.isMobilePhone &&
        params.activeSidebarIsOpen &&
        params.isActiveSidebarDockedInline
            ? params.activeSidebarWidth
            : 0
    const availableSurfaceStackWidth = Math.max(
        0,
        params.viewportWidth - actionBarWidth - lockedSidebarWidth,
    )
    return {
        availableSurfaceStackWidth,
        sideColumnWidth: clampDashboardSideColumnWidth({
            requestedWidth:
                params.aiChatWidth || DASHBOARD_SIDE_COLUMN_DEFAULT_WIDTH,
            availableWidth: availableSurfaceStackWidth,
        }),
    }
}
export function getInitialDashboardSideColumnWidth(params: {
    availableWidth: number
    surfaceLayoutState: PersistedDashboardSurfaceLayoutState
}): number {
    const requestedWidth =
        params.surfaceLayoutState.sideColumnWidthPercent == null
            ? DASHBOARD_SIDE_COLUMN_DEFAULT_WIDTH
            : params.surfaceLayoutState.sideColumnWidthPercent *
              params.availableWidth
    return clampDashboardSideColumnWidth({
        requestedWidth,
        availableWidth: params.availableWidth,
    })
}
export function getExplicitInitialSurfaceLayoutState(
    route: DashboardRoute | undefined,
): PersistedDashboardSurfaceLayoutState | null {
    if (route === 'search') {
        return getDefaultDashboardSurfaceLayoutState()
    }
    if (route === 'agent-chat') {
        return {
            primaryColumn: 'agent-chat',
            secondaryColumn: null,
            focusedColumn: 'agent-chat',
            sideColumnWidthPercent: null,
        }
    }
    return null
}
function getInitialSurfaceLayoutStateFromCache(
    routeState: DashboardRouteStateCache,
): PersistedDashboardSurfaceLayoutState {
    const [primaryRoute, secondaryRoute] = routeState.openRoutes
    if (
        primaryRoute === 'search' &&
        (secondaryRoute === 'agent-chat' || secondaryRoute == null)
    ) {
        return {
            primaryColumn: 'search',
            secondaryColumn:
                secondaryRoute === 'agent-chat' ? 'agent-chat' : null,
            focusedColumn:
                routeState.focusedRoute === 'agent-chat' &&
                secondaryRoute === 'agent-chat'
                    ? 'agent-chat'
                    : 'search',
            sideColumnWidthPercent: routeState.sideColumnWidthPercent,
        }
    }
    if (
        primaryRoute === 'agent-chat' &&
        (secondaryRoute === 'search' || secondaryRoute == null)
    ) {
        return {
            primaryColumn: 'agent-chat',
            secondaryColumn: secondaryRoute === 'search' ? 'search' : null,
            focusedColumn:
                routeState.focusedRoute === 'search' &&
                secondaryRoute === 'search'
                    ? 'search'
                    : 'agent-chat',
            sideColumnWidthPercent: routeState.sideColumnWidthPercent,
        }
    }
    return getDefaultDashboardSurfaceLayoutState()
}
export function getCachedColumnSurfaceLayoutState(
    routeState: DashboardRouteStateCache,
): PersistedDashboardSurfaceLayoutState | null {
    if (routeState.openRoutes.length < 2) {
        return null
    }
    const surfaceLayoutState = getInitialSurfaceLayoutStateFromCache(routeState)
    return surfaceLayoutState.secondaryColumn == null
        ? null
        : surfaceLayoutState
}
export type LegacyDashboardInitialState = {
    activeSidebarState: DashboardInitialActiveSidebarState | null
    surfaceLayoutState: PersistedDashboardSurfaceLayoutState | null
}
export async function getOptionalLocalStorageItem(
    localStorage: LocalStorageServiceInterface,
    key: string,
): Promise<unknown> {
    return localStorage.getItem<unknown>(key).catch(() => null)
}
export async function readLegacyDashboardInitialState(
    localStorage: LocalStorageServiceInterface,
): Promise<LegacyDashboardInitialState> {
    const [activeSidebarValue, activeSidebarModeValue, surfaceLayoutValue] =
        await Promise.all([
            getOptionalLocalStorageItem(
                localStorage,
                DASHBOARD_ACTIVE_SIDEBAR_STORAGE_KEY,
            ),
            getOptionalLocalStorageItem(
                localStorage,
                DASHBOARD_ACTIVE_SIDEBAR_MODE_STORAGE_KEY,
            ),
            getOptionalLocalStorageItem(
                localStorage,
                DASHBOARD_SURFACE_LAYOUT_STORAGE_KEY,
            ),
        ])
    return resolveLegacyDashboardInitialState({
        activeSidebarValue,
        activeSidebarModeValue,
        surfaceLayoutValue,
    })
}
/** Reads the same legacy values synchronously from the page's localStorage. */
export function readLegacyDashboardInitialStateSync(
    storage: DashboardPageLocalStorage,
): LegacyDashboardInitialState {
    return resolveLegacyDashboardInitialState({
        activeSidebarValue: storage.getItem(
            DASHBOARD_ACTIVE_SIDEBAR_STORAGE_KEY,
        ),
        activeSidebarModeValue: storage.getItem(
            DASHBOARD_ACTIVE_SIDEBAR_MODE_STORAGE_KEY,
        ),
        surfaceLayoutValue: storage.getItem(
            DASHBOARD_SURFACE_LAYOUT_STORAGE_KEY,
        ),
    })
}
function resolveLegacyDashboardInitialState(params: {
    activeSidebarValue: unknown
    activeSidebarModeValue: unknown
    surfaceLayoutValue: unknown
}): LegacyDashboardInitialState {
    const { activeSidebarValue, activeSidebarModeValue, surfaceLayoutValue } =
        params
    const activeSidebarMode = resolvePersistedDashboardActiveSidebarMode(
        activeSidebarModeValue,
    )
    const activeSidebarState =
        activeSidebarValue == null && activeSidebarMode == null
            ? null
            : {
                  ...resolvePersistedDashboardActiveSidebarState(
                      activeSidebarValue,
                  ),
                  ...(activeSidebarMode != null
                      ? {
                            activeSidebarMode,
                        }
                      : {}),
              }
    const surfaceLayoutState =
        surfaceLayoutValue == null
            ? null
            : resolvePersistedDashboardSurfaceLayoutState(surfaceLayoutValue)
    const columnSurfaceLayoutState =
        surfaceLayoutState?.secondaryColumn == null ? null : surfaceLayoutState
    return {
        activeSidebarState,
        surfaceLayoutState: columnSurfaceLayoutState,
    }
}
