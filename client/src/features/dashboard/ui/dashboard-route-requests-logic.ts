import { Logic } from '@app/common/features/core/logic/logic'
import type { DashboardRoute } from '@/ui-scripts/types'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type { DashboardRouteRequest } from '../event-router'
import { getDashboardHistoryRouteState } from '../history-state'
import type {
    DashboardColumnActions,
    DashboardInnerProps,
    DashboardNavigationActions,
    DashboardRouteActions,
} from '../types'
import { getDashboardColumnActionMode } from '../utils/dashboard-initial-layout'
import {
    getDashboardRouteFromUrlPathname,
    getDashboardThreadRouteRequestFromCurrentUrl,
    isDashboardRoutePathname,
    normalizeDashboardRoutePathPrefix,
} from '../utils/dashboard-route-url'

export interface DashboardRouteRequestsInputs {
    dashboardContext: DashboardDisplayContext
    routePathPrefix: string | undefined
    initialRoute: DashboardRoute | undefined
    initialRouteThreadRequest: DashboardInnerProps['initialRouteThreadRequest']
    requestedRoute: DashboardInnerProps['requestedRoute']
    dashboard: Pick<
        DashboardRouteActions,
        'setActiveRoute' | 'setShowAIChat' | 'setShowNotes' | 'setShowSettings'
    >
    columns: Pick<
        DashboardColumnActions,
        | 'activateDashboardRoute'
        | 'setAskSearchMode'
        | 'setIsSettingsOverlayRequested'
        | 'setShouldForceNotesRoutePresentation'
        | 'showColumns'
    >
    openAgentChatRoute: DashboardNavigationActions['openAgentChatRoute']
    handleDashboardRouteRequest: (
        request: DashboardRouteRequest,
        options?: { syncUrl?: boolean },
    ) => void
}

export interface DashboardRouteRequestsDeps {
    initialInputs: DashboardRouteRequestsInputs
    /** Recreate route requests when the dashboard owner changes. */
    dashboardOwner: object
}

/**
 * Opens the routes the dashboard is asked for from outside: the initial route
 * and thread, a route requested by the host, and the browser's back and
 * forward buttons.
 */
export class DashboardRouteRequestsLogic extends Logic<
    DashboardRouteRequestsDeps,
    Record<string, never>
> {
    private handledInitialRouteThreadKey: string | null = null
    private lastHandledRequestedRouteId: number | null = null
    private lastSyncedInitialRoute: DashboardRoute | undefined
    private stopPopStateListener: (() => void) | null = null

    constructor(deps: DashboardRouteRequestsDeps) {
        super({ deps, initialState: {} })
        this.lastSyncedInitialRoute = deps.initialInputs.initialRoute
    }

    protected async onInitialize(): Promise<void> {
        this.openInitialRouteThread()
        this.openRequestedRoute()
        this.syncPopStateListener()
    }

    protected onInputsChange(previous: DashboardRouteRequestsInputs): void {
        const inputs = this.currentInputs
        if (
            previous.initialRoute !== inputs.initialRoute ||
            previous.initialRouteThreadRequest !==
                inputs.initialRouteThreadRequest
        ) {
            this.openInitialRouteThread()
        }
        if (previous.requestedRoute !== inputs.requestedRoute) {
            this.openRequestedRoute()
        }
        if (
            previous.initialRoute !== inputs.initialRoute ||
            previous.dashboardContext !== inputs.dashboardContext
        ) {
            this.openChangedInitialRoute()
        }
        if (
            previous.dashboardContext !== inputs.dashboardContext ||
            previous.routePathPrefix !== inputs.routePathPrefix
        ) {
            this.syncPopStateListener()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.stopPopStateListener?.()
        this.stopPopStateListener = null
    }

    private openInitialRouteThread(): void {
        const { initialRoute, initialRouteThreadRequest } = this.currentInputs
        const routeSessionKey =
            initialRouteThreadRequest?.agentSessionId ??
            initialRouteThreadRequest?.threadId
        if (
            initialRoute !== 'agent-chat' ||
            routeSessionKey == null ||
            this.handledInitialRouteThreadKey === routeSessionKey
        ) {
            return
        }
        this.handledInitialRouteThreadKey = routeSessionKey
        this.currentInputs.openAgentChatRoute(initialRouteThreadRequest, {
            syncUrl: false,
        })
    }

    private openRequestedRoute(): void {
        const requestedRoute = this.currentInputs.requestedRoute
        if (
            requestedRoute == null ||
            this.lastHandledRequestedRouteId === requestedRoute.id
        ) {
            return
        }
        this.lastHandledRequestedRouteId = requestedRoute.id
        this.currentInputs.handleDashboardRouteRequest(requestedRoute.request)
    }

    private openChangedInitialRoute(): void {
        const { dashboardContext, initialRoute } = this.currentInputs
        if (
            dashboardContext !== 'dashboard' ||
            initialRoute == null ||
            this.lastSyncedInitialRoute === initialRoute
        ) {
            return
        }
        this.lastSyncedInitialRoute = initialRoute
        this.currentInputs.handleDashboardRouteRequest(
            { route: initialRoute },
            { syncUrl: false },
        )
    }

    private syncPopStateListener(): void {
        this.stopPopStateListener?.()
        this.stopPopStateListener = null
        const { dashboardContext, routePathPrefix } = this.currentInputs
        if (
            dashboardContext !== 'dashboard' ||
            typeof window === 'undefined' ||
            !isDashboardRoutePathname({
                pathname: window.location.pathname,
                routePathPrefix,
            })
        ) {
            return
        }
        const handlePopState = () => this.handlePopState()
        window.addEventListener('popstate', handlePopState)
        this.stopPopStateListener = () =>
            window.removeEventListener('popstate', handlePopState)
    }

    private handlePopState(): void {
        const { routePathPrefix } = this.currentInputs
        const { dashboard, columns } = this.currentInputs
        const normalizedRoutePathPrefix =
            normalizeDashboardRoutePathPrefix(routePathPrefix)
        const normalizedPathname = window.location.pathname.replace(/\/+$/, '')
        const dashboardHistoryRouteState = getDashboardHistoryRouteState(
            window.history.state,
        )
        if (
            normalizedPathname === normalizedRoutePathPrefix &&
            dashboardHistoryRouteState?.kind === 'split'
        ) {
            const nextPrimaryColumn = dashboardHistoryRouteState.primaryColumn
            const nextSecondaryColumn =
                dashboardHistoryRouteState.secondaryColumn
            const nextFocusedColumn = dashboardHistoryRouteState.focusedColumn
            columns.activateDashboardRoute(nextPrimaryColumn)
            columns.activateDashboardRoute(nextSecondaryColumn)
            columns.showColumns(nextPrimaryColumn, nextSecondaryColumn)
            columns.setAskSearchMode(
                getDashboardColumnActionMode(nextFocusedColumn),
            )
            dashboard.setShowAIChat(true)
            dashboard.setShowNotes(false)
            dashboard.setShowSettings(false)
            columns.setIsSettingsOverlayRequested(false)
            columns.setShouldForceNotesRoutePresentation(false)
            dashboard.setActiveRoute(nextFocusedColumn)
            return
        }
        const route =
            normalizedPathname === normalizedRoutePathPrefix
                ? 'search'
                : getDashboardRouteFromUrlPathname({
                      pathname: window.location.pathname,
                      routePathPrefix,
                  })
        if (route == null) {
            return
        }
        const routeRequest: DashboardRouteRequest =
            route === 'agent-chat'
                ? {
                      route,
                      ...getDashboardThreadRouteRequestFromCurrentUrl(
                          route,
                          routePathPrefix,
                      ),
                  }
                : { route }
        this.currentInputs.handleDashboardRouteRequest(routeRequest, {
            syncUrl: false,
        })
    }
}
