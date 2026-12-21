import { getUntracked } from 'proxy-compare'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import type { ViewsRouteOpenRequest } from '@/features/views/types'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type {
    DashboardNotesRequest,
    DashboardRouteRequest,
    DashboardSelectorNotesRequest,
} from '../event-router'
import type {
    DashboardColumnActions,
    DashboardNavigationActions,
    DashboardRouteActions,
} from '../types'

export type DashboardSettingsInitialRoute = 'main' | 'billing'

export interface DashboardRouteOpenersInputs {
    dashboardContext: DashboardDisplayContext
    shouldUseSingleRouteLayout: boolean
    dashboard: Pick<
        DashboardRouteActions,
        | 'setActiveRoute'
        | 'setShowSettings'
        | 'showNotesForDashboardRequest'
        | 'viewNoteForSelector'
    >
    columns: Pick<
        DashboardColumnActions,
        | 'activateDashboardRoute'
        | 'clearInactiveRouteStateForRouteSwitch'
        | 'persistSingleDashboardRoute'
        | 'setIsSettingsOverlayRequested'
        | 'setShouldForceNotesRoutePresentation'
    >
    navigation: DashboardNavigationActions
}

export interface DashboardRouteOpenersDeps {
    initialInputs: DashboardRouteOpenersInputs
    /** Recreate route openers when the dashboard owner changes. */
    dashboardOwner: object
}

export interface DashboardRouteOpenersState {
    isViewsEditorHostMounted: boolean
    viewsRouteOpenRequest: ViewsRouteOpenRequest | null
    settingsSearchQuery: string | undefined
    settingsInitialRoute: DashboardSettingsInitialRoute | undefined
    transcriptContent: ReaderSidebarContent | undefined
}

type RouteOptions = { syncUrl?: boolean }

/**
 * Opens the dashboard's routes other than search and AI chat: notes,
 * settings and transcripts.
 */
export class DashboardRouteOpenersLogic extends Logic<
    DashboardRouteOpenersDeps,
    DashboardRouteOpenersState
> {
    constructor(deps: DashboardRouteOpenersDeps) {
        super({
            deps,
            initialState: {
                isViewsEditorHostMounted: false,
                viewsRouteOpenRequest: null,
                settingsSearchQuery: undefined,
                settingsInitialRoute: undefined,
                transcriptContent: undefined,
            },
        })
    }

    clearTranscriptContent = (): void => {
        this.setState({ transcriptContent: undefined })
    }

    openNotesRoute = (request: DashboardNotesRequest = {}): void => {
        const { columns, dashboard } = this.currentInputs
        columns.setShouldForceNotesRoutePresentation(true)
        if (!columns.activateDashboardRoute('notes')) {
            return
        }
        columns.persistSingleDashboardRoute('notes')
        dashboard.showNotesForDashboardRequest(request)
    }

    openNotesOverlayOrRoute = (request: DashboardNotesRequest = {}): void => {
        if (this.currentInputs.shouldUseSingleRouteLayout) {
            this.openNotesRoute(request)
            return
        }
        this.currentInputs.columns.setShouldForceNotesRoutePresentation(false)
        this.currentInputs.dashboard.showNotesForDashboardRequest(request)
    }

    viewNoteRoute = (request: DashboardSelectorNotesRequest): void => {
        const { columns, dashboard } = this.currentInputs
        columns.setShouldForceNotesRoutePresentation(true)
        if (!columns.activateDashboardRoute('notes')) {
            return
        }
        columns.persistSingleDashboardRoute('notes')
        dashboard.viewNoteForSelector(request)
    }

    openSettingsRoute = (
        searchQuery?: string,
        options?: { initialRoute?: DashboardSettingsInitialRoute },
    ): void => {
        const { columns, dashboard } = this.currentInputs
        columns.setIsSettingsOverlayRequested(true)
        this.setState({
            settingsSearchQuery: searchQuery,
            settingsInitialRoute: options?.initialRoute,
        })
        dashboard.setShowSettings(true, {
            preserveNotes: this.currentInputs.dashboardContext === 'sidebar',
            preserveActiveRoute: true,
        })
    }

    openViewsEditorOverlay = (request: ViewsRouteOpenRequest): void => {
        this.setState({ isViewsEditorHostMounted: true })
        if (request.preloadOnly === true) {
            return
        }
        this.setState({ viewsRouteOpenRequest: request })
    }

    clearViewsRouteOpenRequest = (request: ViewsRouteOpenRequest): void => {
        // The views route gets the request from tracked state, as a proxy.
        if (
            this.state.viewsRouteOpenRequest ===
            (getUntracked(request) ?? request)
        ) {
            this.setState({ viewsRouteOpenRequest: null })
        }
    }

    handleDashboardRouteRequest = (
        request: DashboardRouteRequest,
        options?: RouteOptions,
    ): void => {
        const { navigation } = this.currentInputs
        const syncUrl = options?.syncUrl
        switch (request.route) {
            case 'search':
                navigation.openSearchRoute(request.searchQuery, {
                    syncUrl,
                })
                return
            case 'agent-chat':
                navigation.openAgentChatRoute(request, { syncUrl })
                return
            case 'notes':
                this.openNotesRoute({})
                return
            case 'settings':
                this.openSettingsRoute(request.settingsSearchQuery)
                return
            default:
                this.openTranscriptRoute(request)
        }
    }

    private openTranscriptRoute(request: DashboardRouteRequest): void {
        const { columns, dashboard } = this.currentInputs
        if (!columns.activateDashboardRoute('transcript')) {
            return
        }
        columns.persistSingleDashboardRoute('transcript')
        columns.clearInactiveRouteStateForRouteSwitch()
        if (request.transcriptContent != null) {
            this.setState({ transcriptContent: request.transcriptContent })
        }
        dashboard.setActiveRoute('transcript')
    }
}
