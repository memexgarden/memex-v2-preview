import { Logic } from '@app/common/features/core/logic/logic'
import type { DashboardRoute } from '@/ui-scripts/types'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type { ColumnType, DashboardLogic } from './dashboard-logic'
import { withDashboardHistoryRouteState } from '../history-state'
import {
    clampDashboardSideColumnWidth,
    getDashboardActionModeColumn,
    getDashboardColumnActionMode,
    getDashboardSurfaceStackWidths,
} from '../utils/dashboard-initial-layout'
import { isDashboardOnMobileAppDisplay } from '../utils/dashboard-mobile-app-display'
import type { DashboardActionMode } from '../utils/dashboard-overlay-meta'
import {
    type DashboardStackRoute,
    getDashboardUrlPathForRoute,
    isDashboardColumnStackRoute,
    isDashboardRoutePathname,
    normalizeDashboardRoutePathPrefix,
} from '../utils/dashboard-route-url'

export interface DashboardColumnsInputs {
    dashboardContext: DashboardDisplayContext
    isMobileAppWebView: boolean
    isMobilePhone: boolean
    viewportWidth: number
    routePathPrefix: string | undefined
    /** The viewport is too narrow for two columns. */
    shouldUseSingleRouteLayout: boolean
    isSidebarRouteVisible: boolean | undefined
    onSidebarRouteActivated: (() => void) | undefined
    /** Read once, when the Logic is created. */
    initialPrimaryColumn: ColumnType
    initialSecondaryColumn: ColumnType | null
    initialFocusedColumn: ColumnType
    initialRoute: DashboardStackRoute | undefined
    /** The search column opens on the first render, not after mount. */
    opensSearchColumnOnMount: boolean
}

export interface DashboardColumnsDeps {
    dashboardLogic: DashboardLogic
    initialInputs: DashboardColumnsInputs
}

export interface DashboardColumnsState {
    primaryColumn: ColumnType
    secondaryColumn: ColumnType | null
    askSearchMode: DashboardActionMode
    isResizing: boolean
    /** The routes mounted so far, in the order they were first opened. */
    mountedRouteOrder: DashboardStackRoute[]
    hasResolvedInitialRoute: boolean
    activeSidebarRoute: DashboardStackRoute | null
    secondaryColumnSidebarOpenColumn: ColumnType | null
    secondaryColumnSidebarPointerHasEnteredOverlay: boolean
    isSettingsOverlayRequested: boolean
    shouldForceNotesRoutePresentation: boolean
}

function getInitialMountedRouteOrder(
    inputs: DashboardColumnsInputs,
): DashboardStackRoute[] {
    const routes: DashboardStackRoute[] =
        inputs.initialSecondaryColumn == null
            ? []
            : [inputs.initialPrimaryColumn, inputs.initialSecondaryColumn]
    if (inputs.initialRoute != null) {
        routes.push(inputs.initialRoute)
    }
    if (inputs.opensSearchColumnOnMount) {
        routes.push('search')
    }
    return Array.from(new Set(routes))
}

/**
 * The dashboard's columns: which routes are shown and mounted, the side
 * column's width and sidebar, the persisted layout and the URL.
 */
export class DashboardColumnsLogic extends Logic<
    DashboardColumnsDeps,
    DashboardColumnsState
> {
    /** Read by the fallback route timer, so it is not state. */
    private initialRouteResolved: boolean
    private surfaceStackElement: HTMLDivElement | null = null
    /** The search column opened on mount still has its layout to save. */
    private shouldPersistMountedSearchColumn: boolean

    constructor(deps: DashboardColumnsDeps) {
        const inputs = deps.initialInputs
        const hasResolvedInitialRoute =
            inputs.initialRoute != null ||
            inputs.initialSecondaryColumn != null ||
            inputs.opensSearchColumnOnMount
        super({
            deps,
            initialState: {
                primaryColumn: inputs.initialPrimaryColumn,
                secondaryColumn: inputs.initialSecondaryColumn,
                askSearchMode: getDashboardColumnActionMode(
                    inputs.initialFocusedColumn,
                ),
                isResizing: false,
                mountedRouteOrder: getInitialMountedRouteOrder(inputs),
                hasResolvedInitialRoute,
                activeSidebarRoute:
                    inputs.dashboardContext === 'sidebar' &&
                    inputs.initialRoute != null
                        ? inputs.initialRoute
                        : null,
                secondaryColumnSidebarOpenColumn: null,
                secondaryColumnSidebarPointerHasEnteredOverlay: false,
                isSettingsOverlayRequested: false,
                shouldForceNotesRoutePresentation: false,
            },
        })
        this.initialRouteResolved = hasResolvedInitialRoute
        this.shouldPersistMountedSearchColumn = inputs.opensSearchColumnOnMount
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.subscribe(() => {
                // After the handler that changed the columns has finished.
                queueMicrotask(() => this.collapseToSingleRouteIfNeeded())
            }),
        )
        this.collapseToSingleRouteIfNeeded()
        if (this.shouldPersistMountedSearchColumn) {
            this.shouldPersistMountedSearchColumn = false
            // Saved as opening the search column saves it.
            this.persistDashboardSurfaceLayout({
                primaryColumn: 'search',
                secondaryColumn: null,
                focusedColumn: 'search',
            })
        }
    }

    protected onInputsChange(previous: DashboardColumnsInputs): void {
        // The phone sheet can reopen before the next route event arrives.
        // Keep the mounted routes and their drafts, but dismiss the selection.
        if (
            this.currentInputs.dashboardContext === 'sidebar' &&
            previous.isSidebarRouteVisible === true &&
            this.currentInputs.isSidebarRouteVisible === false
        ) {
            this.setState({ activeSidebarRoute: null })
        }
        if (
            previous.shouldUseSingleRouteLayout !==
            this.currentInputs.shouldUseSingleRouteLayout
        ) {
            this.collapseToSingleRouteIfNeeded()
        }
    }

    /** Hidden sidebar routes stay mounted in the sidebar dashboard. */
    private get shouldPreserveHiddenSidebarRoutes(): boolean {
        return this.currentInputs.dashboardContext === 'sidebar'
    }

    isInitialRouteResolved = (): boolean => this.initialRouteResolved

    isDashboardColumnVisible = (type: ColumnType): boolean =>
        type === this.state.primaryColumn || type === this.state.secondaryColumn

    setSurfaceStackElement = (element: HTMLDivElement | null): void => {
        this.surfaceStackElement = element
    }

    setIsResizing = (isResizing: boolean): void => {
        this.setState({ isResizing })
    }

    setPrimaryColumn = (primaryColumn: ColumnType): void => {
        this.setState({ primaryColumn })
    }

    setAskSearchMode = (askSearchMode: DashboardActionMode): void => {
        this.setState({ askSearchMode })
    }

    showColumns = (
        primaryColumn: ColumnType,
        secondaryColumn: ColumnType | null,
    ): void => {
        this.setState({
            primaryColumn,
            secondaryColumn,
            secondaryColumnSidebarOpenColumn: null,
        })
    }

    setIsSettingsOverlayRequested = (value: boolean): void => {
        this.setState({ isSettingsOverlayRequested: value })
    }

    setShouldForceNotesRoutePresentation = (value: boolean): void => {
        this.setState({ shouldForceNotesRoutePresentation: value })
    }

    ensureDashboardRouteMounted = (route: DashboardStackRoute): void => {
        const current = this.state.mountedRouteOrder
        if (!current.includes(route)) {
            this.setState({ mountedRouteOrder: [...current, route] })
        }
    }

    /** Marks the route as opened. Returns false when it must stay hidden. */
    activateDashboardRoute = (route: DashboardStackRoute): boolean => {
        const {
            dashboardContext,
            isSidebarRouteVisible,
            shouldUseSingleRouteLayout,
        } = this.currentInputs
        const previousSidebarRoute = this.state.activeSidebarRoute
        this.initialRouteResolved = true
        this.setState({ hasResolvedInitialRoute: true })
        if (dashboardContext === 'sidebar') {
            this.setState({ activeSidebarRoute: route })
        }
        this.currentInputs.onSidebarRouteActivated?.()
        const isSidebarRouteSurfaceVisible =
            dashboardContext !== 'sidebar' || isSidebarRouteVisible !== false
        if (
            this.shouldPreserveHiddenSidebarRoutes &&
            !isSidebarRouteSurfaceVisible &&
            previousSidebarRoute === route
        ) {
            return false
        }
        if (
            isDashboardColumnStackRoute(route) ||
            route === 'notes' ||
            shouldUseSingleRouteLayout ||
            dashboardContext === 'sidebar'
        ) {
            this.ensureDashboardRouteMounted(route)
        }
        return true
    }

    clearInactiveRouteStateForRouteSwitch = (): void => {
        if (this.shouldPreserveHiddenSidebarRoutes) {
            return
        }
        const { dashboardLogic } = this.deps
        dashboardLogic.setShowNotes(false)
        dashboardLogic.setShowSettings(false)
        this.setState({
            isSettingsOverlayRequested: false,
            shouldForceNotesRoutePresentation: false,
        })
    }

    toggleActiveSidebarOverlay = (): void => {
        const { dashboardLogic } = this.deps
        if (dashboardLogic.state.activeSidebarIsOpen) {
            dashboardLogic.closeActiveSidebar()
            return
        }
        dashboardLogic.openActiveSidebarOverlay()
    }

    closeUnifiedMode = (mode: DashboardActionMode): void => {
        const { primaryColumn, secondaryColumn } = this.state
        if (secondaryColumn == null) {
            return
        }
        const columnToHide = getDashboardActionModeColumn(mode)
        if (!this.isDashboardColumnVisible(columnToHide)) {
            return
        }
        const remainingColumn =
            columnToHide === primaryColumn ? secondaryColumn : primaryColumn
        this.showColumns(remainingColumn, null)
        this.setAskSearchMode(getDashboardColumnActionMode(remainingColumn))
        this.persistDashboardSurfaceLayout({
            primaryColumn: remainingColumn,
            secondaryColumn: null,
            focusedColumn: remainingColumn,
        })
        this.syncDashboardUrl({
            route: remainingColumn,
            primaryColumn: remainingColumn,
            secondaryColumn: null,
            focusedColumn: remainingColumn,
        })
        this.deps.dashboardLogic.setShowAIChat(remainingColumn === 'agent-chat')
    }

    openSecondaryColumnSidebarPreview = (type: ColumnType): void => {
        if (this.state.secondaryColumnSidebarOpenColumn === type) {
            return
        }
        this.setState({
            secondaryColumnSidebarOpenColumn: type,
            secondaryColumnSidebarPointerHasEnteredOverlay: false,
        })
    }

    toggleSecondaryColumnSidebar = (type: ColumnType): void => {
        this.setState({
            secondaryColumnSidebarOpenColumn:
                this.state.secondaryColumnSidebarOpenColumn === type
                    ? null
                    : type,
            secondaryColumnSidebarPointerHasEnteredOverlay: false,
        })
    }

    markSecondaryColumnSidebarPointerEntered = (type: ColumnType): void => {
        if (
            this.state.secondaryColumnSidebarOpenColumn !== type ||
            this.state.secondaryColumnSidebarPointerHasEnteredOverlay
        ) {
            return
        }
        this.setState({ secondaryColumnSidebarPointerHasEnteredOverlay: true })
    }

    closeSecondaryColumnSidebarOverlayPreview = (type: ColumnType): void => {
        if (
            this.state.secondaryColumnSidebarOpenColumn !== type ||
            !this.state.secondaryColumnSidebarPointerHasEnteredOverlay
        ) {
            return
        }
        this.setState({
            secondaryColumnSidebarOpenColumn: null,
            secondaryColumnSidebarPointerHasEnteredOverlay: false,
        })
    }

    /** Drags the border between the columns to resize the side column. */
    startColumnResize = (event: {
        clientX: number
        preventDefault(): void
    }): void => {
        const { primaryColumn, secondaryColumn, askSearchMode } = this.state
        const stackElement = this.surfaceStackElement
        if (secondaryColumn == null || stackElement == null) {
            return
        }
        event.preventDefault()
        this.setState({ isResizing: true })
        const widths = this.getSurfaceStackWidths()
        let latestWidth = widths.sideColumnWidth
        let latestAvailableWidth = widths.availableSurfaceStackWidth
        const updateWidth = (clientX: number) => {
            const rect = stackElement.getBoundingClientRect()
            latestAvailableWidth = rect.width
            latestWidth = clampDashboardSideColumnWidth({
                requestedWidth: rect.right - clientX,
                availableWidth: latestAvailableWidth,
            })
            this.deps.dashboardLogic.setAIChatWidth(latestWidth)
        }
        const handlePointerMove = (pointerEvent: PointerEvent) => {
            updateWidth(pointerEvent.clientX)
        }
        const stopResize = () => {
            this.setState({ isResizing: false })
            this.persistDashboardSurfaceLayout({
                primaryColumn,
                secondaryColumn,
                focusedColumn: getDashboardActionModeColumn(askSearchMode),
                sideColumnWidth: latestWidth,
                availableWidth: latestAvailableWidth,
            })
            window.removeEventListener('pointermove', handlePointerMove)
            window.removeEventListener('pointerup', stopResize)
            window.removeEventListener('pointercancel', stopResize)
        }
        updateWidth(event.clientX)
        window.addEventListener('pointermove', handlePointerMove)
        window.addEventListener('pointerup', stopResize)
        window.addEventListener('pointercancel', stopResize)
    }

    persistSingleDashboardRoute = (route: DashboardRoute): void => {
        this.deps.dashboardLogic.persistDashboardRouteState({
            openRoutes: [route],
            focusedRoute: route,
        })
    }

    persistDashboardSurfaceLayout = (params: {
        primaryColumn: ColumnType
        secondaryColumn: ColumnType | null
        focusedColumn: ColumnType
        sideColumnWidth?: number
        availableWidth?: number
    }): void => {
        const widths = this.getSurfaceStackWidths()
        const availableWidth =
            params.availableWidth ?? widths.availableSurfaceStackWidth
        const width = params.sideColumnWidth ?? widths.sideColumnWidth
        const sideColumnWidthPercent =
            params.secondaryColumn == null || availableWidth <= 0
                ? null
                : width / availableWidth
        this.deps.dashboardLogic.persistDashboardSurfaceLayout({
            primaryColumn: params.primaryColumn,
            secondaryColumn: params.secondaryColumn,
            focusedColumn: params.focusedColumn,
            sideColumnWidthPercent,
        })
    }

    syncDashboardUrl = (params: {
        route: DashboardRoute
        primaryColumn?: ColumnType
        secondaryColumn: ColumnType | null
        focusedColumn?: ColumnType
        syncUrl?: boolean
    }): void => {
        const { dashboardContext, isMobileAppWebView, routePathPrefix } =
            this.currentInputs
        if (
            params.syncUrl === false ||
            dashboardContext !== 'dashboard' ||
            isDashboardOnMobileAppDisplay({ isMobileAppWebView }) ||
            typeof window === 'undefined' ||
            !isDashboardRoutePathname({
                pathname: window.location.pathname,
                routePathPrefix,
            })
        ) {
            return
        }
        const nextPath =
            params.secondaryColumn == null
                ? getDashboardUrlPathForRoute({
                      route: params.route,
                      routePathPrefix,
                  })
                : normalizeDashboardRoutePathPrefix(routePathPrefix)
        if (nextPath == null) {
            return
        }
        const primaryColumn = this.state.primaryColumn
        const dashboardRouteState =
            params.secondaryColumn == null
                ? ({
                      kind: 'single',
                      route: params.route,
                  } as const)
                : ({
                      kind: 'split',
                      primaryColumn: params.primaryColumn ?? primaryColumn,
                      secondaryColumn: params.secondaryColumn,
                      focusedColumn:
                          params.focusedColumn ??
                          (params.route === 'search' ||
                          params.route === 'agent-chat'
                              ? params.route
                              : primaryColumn),
                  } as const)
        const nextUrl = `${nextPath}${window.location.search}${window.location.hash}`
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
        const historyState = withDashboardHistoryRouteState(
            window.history.state,
            dashboardRouteState,
        )
        if (nextUrl === currentUrl) {
            window.history.replaceState(historyState, '', nextUrl)
            return
        }
        window.history.pushState(historyState, '', nextUrl)
        window.dispatchEvent(new Event('popstate'))
    }

    private getSurfaceStackWidths() {
        const { dashboardContext, isMobilePhone, viewportWidth } =
            this.currentInputs
        const dashboardState = this.deps.dashboardLogic.state
        return getDashboardSurfaceStackWidths({
            isMobilePhone,
            isActiveSidebarDockedInline:
                dashboardContext !== 'sidebar' &&
                dashboardState.activeSidebarMode === 'locked',
            activeSidebarIsOpen: dashboardState.activeSidebarIsOpen,
            activeSidebarWidth: dashboardState.activeSidebarWidth,
            aiChatWidth: dashboardState.aiChatWidth,
            viewportWidth,
        })
    }

    private collapseToSingleRouteIfNeeded(): void {
        const { primaryColumn, secondaryColumn } = this.state
        if (
            !this.currentInputs.shouldUseSingleRouteLayout ||
            secondaryColumn == null
        ) {
            return
        }
        this.showColumns(primaryColumn, null)
        this.setAskSearchMode(getDashboardColumnActionMode(primaryColumn))
        this.persistDashboardSurfaceLayout({
            primaryColumn,
            secondaryColumn: null,
            focusedColumn: primaryColumn,
        })
        this.syncDashboardUrl({
            route: primaryColumn,
            primaryColumn,
            secondaryColumn: null,
            focusedColumn: primaryColumn,
        })
        this.deps.dashboardLogic.setShowAIChat(primaryColumn === 'agent-chat')
        this.deps.dashboardLogic.setActiveRoute(primaryColumn)
    }
}
