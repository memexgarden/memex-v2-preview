import { Logic } from '@app/common/features/core/logic/logic'
import type { SharedSearchScopeDefinition } from '@app/common/features/sharing/types'
import type { UserSettings } from '@app/common/features/users/types'
import type { ViewEntity } from '@app/common/features/views/types'
import type { SettingsReader } from '@/features/settings/types'
import {
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from '@/ui-scripts/content-entity-cache'
import type { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import type { DashboardActionModeSelectionOptions } from './action-bar'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type { DashboardRouteRequest } from '../event-router'
import type {
    DashboardColumnActions,
    DashboardInnerProps,
    DashboardRouteActions,
    SearchSelectionController,
} from '../types'
import { isPersistedContentEntity } from '../utils/dashboard-entity-guards'
import { getDashboardActionModeColumn } from '../utils/dashboard-initial-layout'
import type { DashboardActionMode } from '../utils/dashboard-overlay-meta'
import {
    getDashboardUrlPathForRoute,
    isDashboardRoutePathname,
} from '../utils/dashboard-route-url'

type CreateSelectionController = ReturnType<
    typeof useUICapabilities
>['search']['createSelectionController']

export interface DashboardSearchNavigationInputs {
    dashboardContext: DashboardDisplayContext
    routePathPrefix: string | undefined
    shouldUseSingleRouteLayout: boolean
    readContentCache: () => Parameters<typeof resolveCurrentContentEntity>[0]
    requestAiSetupIfMissing: () => Promise<boolean>
    hasConnectedAIProvider: (
        connections:
            | UserSettings['aiChat']['config']['aiProviderConnections']
            | undefined,
    ) => boolean
    showAiSetup: () => void
    dashboard: Pick<
        DashboardRouteActions,
        | 'hideActiveSidebar'
        | 'openActiveSidebarOverlay'
        | 'setActiveRoute'
        | 'setShowAIChat'
    >
    columns: Pick<
        DashboardColumnActions,
        | 'activateDashboardRoute'
        | 'clearInactiveRouteStateForRouteSwitch'
        | 'isDashboardColumnVisible'
        | 'persistDashboardSurfaceLayout'
        | 'readColumns'
        | 'setAskSearchMode'
        | 'setPrimaryColumn'
        | 'showColumns'
        | 'syncDashboardUrl'
    >
    events: DashboardInnerProps['events']
    onOpenDashboard: DashboardInnerProps['onOpenDashboard']
    /** Read once, when the Logic is created. */
    initialAgentSessionId: string | undefined
    /** Read once: the search column opens on the first render. */
    opensSearchColumnOnMount: boolean
    /** Read once: a view deep link selects its view on mount instead of My Library. */
    hasInitialSelectedDashboardView: boolean
    defaultSearchContentScope?: 'page'
    /**
     * A phone does not focus the search input on mount (read once), and
     * asks for an AI provider sign-in before the AI chat opens.
     */
    isMobilePhone: boolean
    createSelectionController: CreateSelectionController
}

export interface DashboardSearchNavigationDeps {
    initialInputs: DashboardSearchNavigationInputs
    settings: SettingsReader
    searchPersistence: Parameters<CreateSelectionController>[0]
    /** Recreate navigation when its dashboard owner is replaced. */
    dashboardOwner: object
}

type Seed<Fields = object> = ({ id: number } & Fields) | null

export interface DashboardSearchNavigationState {
    searchQuerySeed: Seed<{ query: string }>
    searchViewFilterSeed: Seed<{ view: ViewEntity }>
    searchResetSeed: Seed
    searchLibrarySourceSeed: Seed
    searchDefinitionSeed: Seed<{ definition: SharedSearchScopeDefinition }>
    focusSearchInputRequestKey: number | undefined
    activeAgentSessionId: string | undefined
    searchSelectionController: SearchSelectionController
}

type OpenAgentChatRequest = Pick<
    DashboardRouteRequest,
    'agentSessionId' | 'threadId' | 'messageId'
>

function nextSeedId(seed: Seed): number {
    return (seed?.id ?? 0) + 1
}

/**
 * Opens the search and AI chat columns: the action bar's modes, the seeds the
 * search column applies when it opens, and the AI chat session in the URL.
 */
export class DashboardSearchNavigationLogic extends Logic<
    DashboardSearchNavigationDeps,
    DashboardSearchNavigationState
> {
    constructor(deps: DashboardSearchNavigationDeps) {
        const inputs = deps.initialInputs
        // A search column opened on mount starts with the seeds that
        // openSearchRoute gives it: the library source and, except on a
        // phone, a focused input.
        const opensSearchColumn = inputs.opensSearchColumnOnMount
        super({
            deps,
            initialState: {
                searchQuerySeed: null,
                searchViewFilterSeed: null,
                searchResetSeed: null,
                searchLibrarySourceSeed:
                    opensSearchColumn &&
                    !inputs.hasInitialSelectedDashboardView &&
                    inputs.defaultSearchContentScope !== 'page'
                        ? { id: 1 }
                        : null,
                searchDefinitionSeed: null,
                focusSearchInputRequestKey:
                    opensSearchColumn && !inputs.isMobilePhone ? 1 : undefined,
                activeAgentSessionId: inputs.initialAgentSessionId,
                searchSelectionController: inputs.createSelectionController(
                    deps.searchPersistence,
                ),
            },
        })
    }

    setSearchDefinitionSeed = (definition: SharedSearchScopeDefinition) => {
        this.setState({
            searchDefinitionSeed: {
                id: nextSeedId(this.state.searchDefinitionSeed),
                definition,
            },
        })
    }

    /** Clears the search column's filters the next time it renders. */
    resetSearch = (): void => {
        this.setState({
            searchResetSeed: { id: nextSeedId(this.state.searchResetSeed) },
        })
    }

    selectUnifiedMode = (
        mode: DashboardActionMode,
        options?: DashboardActionModeSelectionOptions & {
            preserveSearchSource?: boolean
        },
    ): boolean => {
        const {
            dashboardContext,
            onOpenDashboard,
            shouldUseSingleRouteLayout,
        } = this.currentInputs
        const { dashboard, columns } = this.currentInputs
        if (
            dashboardContext === 'sidebar' &&
            mode === 'search' &&
            options?.shiftKey === true &&
            onOpenDashboard != null
        ) {
            void onOpenDashboard()
            return true
        }
        // Ask about the page runs the same flow as the sidebar ribbon: the
        // command is queued first and opens the route itself, so the chat
        // composer starts with the prompt instead of being swapped mid-send.
        if (
            dashboardContext === 'sidebar' &&
            mode === 'ask' &&
            options?.shiftKey !== true &&
            this.mentionCurrentContentInAgentChat(true)
        ) {
            return true
        }
        const nextColumn = getDashboardActionModeColumn(mode)
        const { primaryColumn, secondaryColumn } = columns.readColumns()
        let nextPrimaryColumn = primaryColumn
        let nextSecondaryColumn = secondaryColumn
        if (!columns.activateDashboardRoute(nextColumn)) {
            return false
        }
        if (!options?.openInSideColumn || shouldUseSingleRouteLayout) {
            nextPrimaryColumn = nextColumn
            nextSecondaryColumn = null
            columns.showColumns(nextPrimaryColumn, null)
        } else if (!columns.isDashboardColumnVisible(nextColumn)) {
            nextSecondaryColumn = nextColumn
            columns.showColumns(primaryColumn, nextColumn)
        }
        columns.setAskSearchMode(mode)
        columns.persistDashboardSurfaceLayout({
            primaryColumn: nextPrimaryColumn,
            secondaryColumn: nextSecondaryColumn,
            focusedColumn: nextColumn,
        })
        columns.syncDashboardUrl({
            route: mode === 'ask' ? 'agent-chat' : 'search',
            primaryColumn: nextPrimaryColumn,
            secondaryColumn: nextSecondaryColumn,
            focusedColumn: nextColumn,
            syncUrl: options?.syncUrl,
        })
        if (mode === 'ask') {
            dashboard.setShowAIChat(true)
            if (dashboardContext === 'sidebar') {
                this.mentionCurrentContentInAgentChat(
                    options?.shiftKey !== true,
                )
            }
        } else if (dashboardContext !== 'sidebar') {
            dashboard.setShowAIChat(false)
        }
        if (
            mode === 'search' &&
            !options?.preserveSearchSource &&
            this.currentInputs.defaultSearchContentScope !== 'page'
        ) {
            this.setState({
                searchLibrarySourceSeed: {
                    id: nextSeedId(this.state.searchLibrarySourceSeed),
                },
            })
        }
        columns.clearInactiveRouteStateForRouteSwitch()
        dashboard.setActiveRoute(mode === 'ask' ? 'agent-chat' : 'search')
        return true
    }

    openSearchRoute = (
        searchQuery?: string,
        options?: {
            syncUrl?: boolean
            view?: ViewEntity
        },
    ): void => {
        const { dashboard, columns } = this.currentInputs
        if (this.currentInputs.dashboardContext === 'sidebar') {
            dashboard.hideActiveSidebar()
        }
        const didSelectMode = this.selectUnifiedMode('search', {
            openInSideColumn: false,
            syncUrl: options?.syncUrl,
            preserveSearchSource: options?.view != null,
        })
        if (!didSelectMode) {
            return
        }
        columns.clearInactiveRouteStateForRouteSwitch()
        dashboard.setActiveRoute('search')
        const state = this.state
        // A phone never focuses the search input on its own.
        if (!this.currentInputs.isMobilePhone) {
            this.setState({
                focusSearchInputRequestKey:
                    (state.focusSearchInputRequestKey ?? 0) + 1,
            })
        }
        if (options?.view != null) {
            this.setState({
                searchViewFilterSeed: {
                    id: nextSeedId(state.searchViewFilterSeed),
                    view: options.view,
                },
            })
            dashboard.openActiveSidebarOverlay()
        }
        if (searchQuery != null) {
            this.setState({
                searchQuerySeed: {
                    id: nextSeedId(state.searchQuerySeed),
                    query: searchQuery,
                },
            })
        }
    }

    syncAgentSessionRoute = (agentSessionId: string | undefined): void => {
        this.setState({ activeAgentSessionId: agentSessionId })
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
        const nextPath =
            getDashboardUrlPathForRoute({
                route: 'agent-chat',
                routePathPrefix,
            }) ?? window.location.pathname
        const params = new URLSearchParams(window.location.search)
        if (agentSessionId) {
            params.set('agentSessionId', agentSessionId)
        } else {
            params.delete('agentSessionId')
        }
        params.delete('threadId')
        params.delete('content_id')
        params.delete('messageId')
        const nextSearch = params.toString()
        const nextUrl = `${nextPath}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
        if (nextUrl === currentUrl) {
            return
        }
        window.history.replaceState(window.history.state, '', nextUrl)
    }

    /**
     * Shows the AI setup instead when no AI provider is connected. The phone
     * layout opens the chat anyway and shows the setup sheet on top of it.
     */
    shouldBlockAgentChat = (): boolean => {
        const {
            requestAiSetupIfMissing,
            hasConnectedAIProvider,
            showAiSetup,
            isMobilePhone,
            shouldUseSingleRouteLayout,
            dashboardContext,
        } = this.currentInputs
        // The phone layout of a narrow browser window counts as a phone.
        if (
            isMobilePhone ||
            (shouldUseSingleRouteLayout && dashboardContext !== 'sidebar')
        ) {
            void requestAiSetupIfMissing()
            return false
        }
        const { settings, settingsLoadState, aiProviderConnectionsLoadState } =
            this.deps.settings.state
        const hasConnectedProvider = hasConnectedAIProvider(
            settings?.aiChat.config.aiProviderConnections,
        )
        if (
            settingsLoadState !== 'success' ||
            aiProviderConnectionsLoadState !== 'success' ||
            hasConnectedProvider
        ) {
            return false
        }
        showAiSetup()
        return true
    }

    openAgentChatRoute = (
        request?: OpenAgentChatRequest,
        options?: {
            syncUrl?: boolean
            openInSideColumn?: boolean
            skipProviderCheck?: boolean
        },
    ): void => {
        if (
            options?.skipProviderCheck !== true &&
            this.shouldBlockAgentChat()
        ) {
            return
        }
        const { dashboard, columns } = this.currentInputs
        const requestedAgentSessionId =
            request?.agentSessionId ?? request?.threadId
        if (this.currentInputs.dashboardContext === 'sidebar') {
            dashboard.hideActiveSidebar()
        }
        if (requestedAgentSessionId != null) {
            this.setState({ activeAgentSessionId: requestedAgentSessionId })
        }
        const didOpen = options?.openInSideColumn
            ? this.selectUnifiedMode('ask', {
                  openInSideColumn: true,
                  syncUrl: options.syncUrl,
              })
            : this.openAskMode(options?.syncUrl)
        if (!didOpen) {
            return
        }
        if (requestedAgentSessionId != null && options?.syncUrl !== false) {
            this.syncAgentSessionRoute(requestedAgentSessionId)
        }
        columns.clearInactiveRouteStateForRouteSwitch()
        dashboard.setActiveRoute('agent-chat')
    }

    openAgentChatInSideColumn = (threadId: string): void => {
        this.openAgentChatRoute(
            { agentSessionId: threadId },
            { openInSideColumn: true },
        )
    }

    private openAskMode(syncUrl: boolean | undefined): boolean {
        const { columns } = this.currentInputs
        if (!columns.activateDashboardRoute('agent-chat')) {
            return false
        }
        const { primaryColumn, secondaryColumn } = columns.readColumns()
        const nextPrimaryColumn =
            secondaryColumn == null ? 'agent-chat' : primaryColumn
        if (secondaryColumn == null) {
            columns.setPrimaryColumn('agent-chat')
        }
        columns.setAskSearchMode('ask')
        columns.persistDashboardSurfaceLayout({
            primaryColumn: nextPrimaryColumn,
            secondaryColumn,
            focusedColumn: 'agent-chat',
        })
        columns.syncDashboardUrl({
            route: 'agent-chat',
            primaryColumn: nextPrimaryColumn,
            secondaryColumn,
            focusedColumn: 'agent-chat',
            syncUrl,
        })
        this.currentInputs.dashboard.setShowAIChat(true)
        return true
    }

    /**
     * The sidebar's ask mode starts with the current page mentioned. Returns
     * false when there is no current page.
     */
    private mentionCurrentContentInAgentChat(instantExecute: boolean): boolean {
        const { readContentCache, events } = this.currentInputs
        const contentCache = readContentCache()
        const currentContentEntity = resolveCurrentContentEntity(contentCache)
        const currentContentEntityId =
            resolveUserLibraryIdByAnyId(
                contentCache,
                currentContentEntity?.id,
            ) ?? currentContentEntity?.id
        if (currentContentEntityId == null) {
            return false
        }
        const persistedContentEntity = isPersistedContentEntity(
            currentContentEntity,
        )
            ? currentContentEntity
            : undefined
        events.emitDetached({
            type: 'dashboardMentionRequested',
            target: 'agent-chat',
            contentEntityId: currentContentEntityId,
            ...(persistedContentEntity != null
                ? { contentEntity: persistedContentEntity }
                : {}),
            instantExecute,
            // As the sidebar ribbon: an open chat thread is shown, not asked again.
            ...(instantExecute ? { skipIfAgentThreadExists: true } : {}),
        })
        return true
    }
}
