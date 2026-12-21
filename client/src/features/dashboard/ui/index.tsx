import { useDomHost } from '@/features/core/logic/dom-host'
import { useDashboardEventRouting } from './routes/use-dashboard-event-routing'
import { useDashboardFileDrop } from './state/use-dashboard-file-drop'
import {
    getDashboardSize,
    useDashboardOverlays,
} from './state/use-dashboard-overlays'
import { useDashboardInPageMcpHandlers } from './routes/use-dashboard-in-page-mcp-handlers'
import { useDashboardRoutes } from './routes/use-dashboard-routes'
import {
    getDashboardColumnSidebarTarget,
    getDashboardRouteLayout,
    getDashboardSurfacePlacement,
    ignoreSearchFiltersToggle,
} from './routes/dashboard-route-layout'
import { DashboardEditorCommandsLogic } from './dashboard-editor-commands-logic'
import { resolveDashboardEditorCommandEditorId } from '../event-router'
import {
    type DashboardBootstrap,
    type DashboardBootstrapParams,
    loadDashboardBootstrap,
    readDashboardBootstrapSync,
} from '../utils/dashboard-bootstrap'
import { getDashboardPageLocalStorage } from '../storage/page-local-storage'
import { useDashboardBootEffects } from './state/use-dashboard-boot-effects'
import { getDashboardRouteVisibility } from './state/use-dashboard-route-visibility'
import { DashboardSharedSidebarColumn } from './layout/dashboard-shared-sidebar-column'
import { DashboardSecondaryColumnSidebarOverlay } from './layout/dashboard-secondary-column-sidebar-overlay'

import { type ControlledDashboardSidebarState } from './dashboard-search-surface'

import DashboardMobileSheet from './dashboard-mobile-sheet'
import { DashboardAccountMenuSheetBody } from './dashboard-account-menu-sheet-body'
import { DashboardSettingsOverlay } from './overlays/dashboard-settings-overlay'

import { DashboardSearchColumnRouteSurface } from './routes/dashboard-search-column-route'
import { KeepAliveActivity } from '@/features/core/ui/components/keep-alive-activity'
import { useRef, type CSSProperties } from 'react'
import { FullScreenOverlayFrame } from '@/features/global-ui-state/ui/full-screen-overlay/frame'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import { useOverlay } from '@/features/core/ui/components/overlay'

import { cn } from '@/features/core/ui/coss/lib/utils'

import { DashboardActionBar } from './action-bar'
import { DashboardMobileActionFooter } from './dashboard-mobile-action-footer'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'

import {
    DashboardLogic,
    type DashboardProps,
    ColumnType,
    getDefaultDashboardActiveSidebarState,
    getDefaultDashboardSurfaceLayoutState,
} from './dashboard-logic'
import {
    DashboardBootstrapLogic,
    type DashboardBootstrapLogicProps,
} from './dashboard-bootstrap-logic'
import { getDefaultDashboardStateCache } from '../state-cache'

import { normalizeDashboardEvent } from '../event-router'

import { useUIContext } from '@/ui-scripts/context-provider'
import {
    buildLandingDemoSignupPath,
    isAnonymousLandingDemoSearch,
    setLandingDemoConversionUserId,
} from '@/features/demo-mode/config'
import type { DashboardRoute } from '@/ui-scripts/types'

import { getDashboardLoadBenchmark } from '@/utils/dashboard-load-benchmark'
import { useFullScreenOverlayState } from '@/features/global-ui-state/ui/full-screen-overlay/use-full-screen-overlay-state'

import { getDashboardViewState } from '../utils/get-dashboard-view-state'

import { SaveAnywherePrompt } from '../save-anywhere-prompt'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { EXTENSION_ONBOARDING_STARTED_PROGRESS_ID } from '@app/common/features/onboarding/constants'
import { isOnboardingOverlayHidden } from '@app/common/features/onboarding/utils'

import { useUICapabilities } from '@/ui-scripts/ui-capabilities'

import type { Props, DashboardInnerProps } from '../types'

import {
    DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH,
    DASHBOARD_SINGLE_ROUTE_MAX_WIDTH,
} from '../utils/dashboard-layout-constants'

import { type DashboardActionMode } from '../utils/dashboard-overlay-meta'
import {
    getDashboardViewportSize,
    getInitialDashboardSearchContainerWidth,
    getInitialDashboardSideColumnWidth,
    getExplicitInitialSurfaceLayoutState,
    getDashboardColumnActionMode,
} from '../utils/dashboard-initial-layout'
import {
    getInitialRouteFromDashboardEventCommands,
    getDashboardRouteFromCurrentUrl,
    getDashboardViewIdFromCurrentUrl,
    getDashboardThreadRouteRequestFromCurrentUrl,
    type DashboardStackRoute,
    isDashboardColumnStackRoute,
    isDashboardRoutePathname,
} from '../utils/dashboard-route-url'
import { OpenSearchResultSurfaceContext } from '@/features/search/ui/search-container/open-search-result'

const DashboardLandingDemoBanner = lazySurface(
    async () =>
        (await import('./layout/dashboard-landing-demo-banner'))
            .DashboardLandingDemoBanner,
)
const DashboardFileDropOverlay = lazySurface(
    async () =>
        (await import('./overlays/dashboard-file-drop-overlay'))
            .DashboardFileDropOverlay,
)
const DashboardUnsavedSettingsDialog = lazySurface(
    async () =>
        (await import('./overlays/dashboard-unsaved-settings-dialog'))
            .DashboardUnsavedSettingsDialog,
)
const DashboardDroppedKindleImportDialog = lazySurface(
    async () =>
        (await import('./overlays/dashboard-dropped-kindle-import-dialog'))
            .DashboardDroppedKindleImportDialog,
)
const DashboardReferenceSearchDialog = lazySurface(
    async () =>
        (await import('./overlays/dashboard-reference-search-overlay'))
            .DashboardReferenceSearchDialog,
)
const DashboardReferenceSearchMobileSheet = lazySurface(
    async () =>
        (await import('./overlays/dashboard-reference-search-sheet'))
            .DashboardReferenceSearchMobileSheet,
)
const DashboardRouteOverlays = lazySurface(
    async () =>
        (await import('./overlays/dashboard-route-overlays'))
            .DashboardRouteOverlays,
)
const DashboardViewsEditorHost = lazySurface(
    async () =>
        (await import('./routes/dashboard-views-editor-host'))
            .DashboardViewsEditorHost,
)
const DashboardNotesRouteSurface = lazySurface(
    async () =>
        (await import('./routes/dashboard-notes-route'))
            .DashboardNotesRouteSurface,
)
const DashboardTranscriptRouteSurface = lazySurface(
    async () =>
        (await import('./routes/dashboard-transcript-route'))
            .DashboardTranscriptRouteSurface,
)
const DashboardAIChatRouteSurface = lazySurface(
    async () =>
        (await import('./routes/dashboard-ai-chat-route'))
            .DashboardAIChatRouteSurface,
)
export const preloadDashboardAIChatRouteSurface = (): Promise<void> =>
    DashboardAIChatRouteSurface.preload()
export const preloadDashboardNotesRouteSurface = (): Promise<void> =>
    DashboardNotesRouteSurface.preload()
const OnboardingResumeOverlay = lazySurface(
    async () =>
        (await import('@/features/onboarding/ui/resume-overlay'))
            .OnboardingResumeOverlay,
)

const SaveNotification = lazySurface(
    async () =>
        (await import('@/features/in-page-ui/ui/save-notification'))
            .SaveNotification,
)
const DashboardSaveNotificationHost = () => {
    const uiContext = useUIContext()
    const globalState = useLogicState(uiContext.globalLogic)
    const saveNotification = globalState.saveNotification
    if (!saveNotification) return null
    return (
        <SaveNotification
            notification={saveNotification}
            onClose={() => uiContext.globalLogic.hideSaveNotification()}
            onAddCredits={() =>
                uiContext.globalLogic.openAddCreditsFromReminder()
            }
        />
    )
}
/** Also hosts the overlays of the mobile sidebar view, which has no dashboard page. */
export const DashboardFullScreenOverlayHost = (props: {
    isMobilePhone: boolean
}) => {
    const uiContext = useUIContext()
    const { fullScreenOverlayRegistry } = useUICapabilities().inPageUi
    const overlay = useFullScreenOverlayState(
        uiContext.globalLogic.fullScreenOverlayStore,
    )

    const dialogOverlay1Context = useFullScreenOverlayContext()
    const isBottomSheet =
        props.isMobilePhone && overlay?.type === 'ai-subscription-setup'
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        portalToDocumentBody: overlay?.portalContainer === 'document-body',
        isOpen:
            overlay != null && !(overlay?.closing ?? false) && !isBottomSheet,
        onClose: dialogOverlay1Context.globalLogic.hideFullScreenOverlay,
        shouldClose: () => (overlay?.dismissible ?? true) && (() => true)(),
        closeOnClickOutside:
            (overlay?.dismissible ?? true) &&
            !(overlay?.isClickThrough ?? false),
        closeOnFocusOut: false,
        restoreFocus: !(overlay?.isClickThrough ?? false),
        disableOverlayRegistration: !(overlay?.dismissible ?? true),
        portalContainer:
            overlay?.portalContainer === 'document-body'
                ? undefined
                : dialogOverlay1Context.shadowRoot,
        documentSurface: undefined,
        zIndex: undefined,
    })
    const DialogOverlay1Content = fullScreenOverlayRegistry[overlay?.type ?? '']
    if (overlay && isBottomSheet) {
        if (overlay.closing) return null
        return (
            <DashboardMobileSheet
                isOpen
                ariaLabel={'Memex dialog'}
                portalContainer={
                    overlay.portalContainer === 'document-body'
                        ? undefined
                        : dialogOverlay1Context.shadowRoot
                }
                bodyPadding="none"
                onClose={
                    dialogOverlay1Context.globalLogic.hideFullScreenOverlay
                }
                shouldClose={() => overlay.dismissible ?? true}
            >
                {DialogOverlay1Content ? (
                    <DialogOverlay1Content {...overlay.props} isMobile />
                ) : null}
            </DashboardMobileSheet>
        )
    }
    return overlay ? (
        <FullScreenOverlayFrame
            overlay={overlay}
            binding={dialogOverlay1}
            content={DialogOverlay1Content}
            modal={dialogOverlay1.modal}
        />
    ) : null
}
export const Dashboard = (props: Props) => {
    const uiContext = useUIContext()
    const globalState = useLogicState(uiContext.globalLogic)
    const deviceInfo = globalState.deviceInfo
    const userId = globalState.user?.id
    const { dashboardSearchViewModeStorageKey } = useUICapabilities().search
    const isSidebarDashboard = props.context === 'sidebar'
    const isLandingDemoRoute =
        typeof window !== 'undefined' &&
        isAnonymousLandingDemoSearch(window.location.search)
    const shouldUsePersistedDashboardState =
        !isSidebarDashboard &&
        typeof props.services.localStorage?.getItem === 'function'
    const initialEventCommands =
        props.initialEventBatch?.events.flatMap((event) =>
            normalizeDashboardEvent(event),
        ) ?? []
    const initialEventRoute =
        getInitialRouteFromDashboardEventCommands(initialEventCommands)
    const browserInitialRoute = getDashboardRouteFromCurrentUrl(
        props.context,
        props.routePathPrefix,
    )
    const effectiveInitialRoute =
        browserInitialRoute ?? initialEventRoute ?? props.initialRoute
    const shouldStartActionBarOnly =
        props.context === 'sidebar' &&
        props.initialRouteBehavior === 'actionBarOnly' &&
        browserInitialRoute == null &&
        initialEventRoute == null &&
        props.initialRoute == null
    const effectiveInitialSelectedDashboardViewId =
        getDashboardViewIdFromCurrentUrl(
            browserInitialRoute,
            props.routePathPrefix,
        ) ?? props.initialSelectedDashboardViewId
    const isDirectViewRoute =
        effectiveInitialSelectedDashboardViewId != null &&
        typeof window !== 'undefined' &&
        !isDashboardRoutePathname({
            pathname: window.location.pathname,
            routePathPrefix: props.routePathPrefix,
        })
    const browserInitialThreadRouteRequest =
        getDashboardThreadRouteRequestFromCurrentUrl(
            browserInitialRoute,
            props.routePathPrefix,
        )
    const explicitInitialSurfaceLayoutState =
        getExplicitInitialSurfaceLayoutState(effectiveInitialRoute)
    const shouldOverridePersistedRouteState =
        explicitInitialSurfaceLayoutState != null
    const defaultDashboardStateCache = getDefaultDashboardStateCache()
    const initialViewportSize = getDashboardViewportSize({
        deviceInfo,
        previewViewportHeight: props.previewViewportHeight,
        previewViewportWidth: props.previewViewportWidth,
    })
    const { viewType: initialDashboardViewType } = getDashboardViewState({
        deviceInfo,
        forceMobile: props.forceMobile === true,
        viewportHeight: initialViewportSize.height,
        viewportWidth: initialViewportSize.width,
    })
    const initialBootstrap: DashboardBootstrap = {
        initialRoute: shouldUsePersistedDashboardState
            ? null
            : effectiveInitialRoute,
        initialActiveSidebarState: shouldUsePersistedDashboardState
            ? null
            : getDefaultDashboardActiveSidebarState(),
        initialSurfaceLayoutState:
            shouldUsePersistedDashboardState &&
            !shouldOverridePersistedRouteState
                ? null
                : (explicitInitialSurfaceLayoutState ??
                  getDefaultDashboardSurfaceLayoutState()),
        initialCollapsedFilterSections: shouldUsePersistedDashboardState
            ? undefined
            : null,
        initialDashboardSearchState: shouldUsePersistedDashboardState
            ? null
            : defaultDashboardStateCache.search,
        initialDashboardFilterSidebarState: shouldUsePersistedDashboardState
            ? null
            : defaultDashboardStateCache.filterSidebar,
    }
    const bootstrapParams: DashboardBootstrapParams = {
        initialBootstrap,
        shouldUsePersistedDashboardState,
        dashboardSearchViewModeStorageKey,
        effectiveInitialRoute,
        explicitInitialSurfaceLayoutState,
        defaultDashboardStateCache,
        context: props.context,
    }
    const loadBootstrap = () =>
        loadDashboardBootstrap({
            ...bootstrapParams,
            localStorage: props.services.localStorage,
        })
    const ownedLogicInputs5: DashboardBootstrapLogicProps<
        typeof initialBootstrap
    > = {
        getInitialBootstrap: () => initialBootstrap,
        readBootstrapSync: () =>
            readDashboardBootstrapSync({
                ...bootstrapParams,
                storage: getDashboardPageLocalStorage(),
            }),
        loadBootstrap,
        isLandingDemoRoute,
        isSidebarDashboard,
        getCurrentAuthUser: () => props.bgModules.auth.getCurrentAuthUser(),
        startLandingDemoSignup: (userId) => {
            setLandingDemoConversionUserId(userId)
            window.location.assign(buildLandingDemoSignupPath(userId))
        },
    }
    const { logic: bootstrapLogic, state: bootstrapState } = useLogic({
        LogicClass: DashboardBootstrapLogic<typeof initialBootstrap>,
        deps: { services: { logger: uiContext.services.logger } },
        inputs: ownedLogicInputs5,
    })
    const {
        bootstrap,
        isLandingDemoBannerVisible,
        landingDemoSignupState,
        shouldRenderDeferredSidebarDashboardInner,
    } = bootstrapState
    if (
        !shouldRenderDeferredSidebarDashboardInner ||
        bootstrap.initialActiveSidebarState == null ||
        bootstrap.initialSurfaceLayoutState == null ||
        bootstrap.initialCollapsedFilterSections === undefined ||
        bootstrap.initialDashboardSearchState == null ||
        bootstrap.initialDashboardFilterSidebarState == null ||
        bootstrap.initialRoute === null
    ) {
        return (
            <div
                className={
                    'relative isolate w-screen h-screen overflow-hidden text-foreground'
                }
            >
                <div />
            </div>
        )
    }
    const initialSearchContainerWidth = getInitialDashboardSearchContainerWidth(
        {
            activeSidebarState: bootstrap.initialActiveSidebarState,
            dashboardViewType: initialDashboardViewType,
            viewportWidth: initialViewportSize.width,
        },
    )
    return (
        <DashboardInner
            {...props}
            isLandingDemoRoute={isLandingDemoRoute}
            isLandingDemoBannerVisible={isLandingDemoBannerVisible}
            isLandingDemoSignupPending={
                landingDemoSignupState === 'running' ||
                landingDemoSignupState === 'success'
            }
            onLandingDemoSignup={bootstrapLogic.handleLandingDemoSignup}
            initialRoute={bootstrap.initialRoute}
            initialRouteThreadRequest={browserInitialThreadRouteRequest}
            initialSelectedDashboardViewId={
                effectiveInitialSelectedDashboardViewId
            }
            isDirectViewRoute={isDirectViewRoute}
            deviceInfo={deviceInfo}
            userId={userId}
            shouldStartActionBarOnly={shouldStartActionBarOnly}
            initialActiveSidebarState={bootstrap.initialActiveSidebarState}
            initialSurfaceLayoutState={bootstrap.initialSurfaceLayoutState}
            initialSearchContainerWidth={initialSearchContainerWidth}
            initialCollapsedFilterSections={
                bootstrap.initialCollapsedFilterSections
            }
            initialDashboardSearchState={bootstrap.initialDashboardSearchState}
            initialDashboardFilterSidebarState={
                bootstrap.initialDashboardFilterSidebarState
            }
            initialDashboardSideColumnWidth={getInitialDashboardSideColumnWidth(
                {
                    availableWidth: initialSearchContainerWidth,
                    surfaceLayoutState: bootstrap.initialSurfaceLayoutState,
                },
            )}
        />
    )
}
const DashboardInner = (props: DashboardInnerProps) => {
    const globalState = useLogicState(props.globalLogic)
    const currentContentEntityId = globalState.currentContentEntity
    const uiContext = useUIContext()
    const benchmark = getDashboardLoadBenchmark()
    const {
        kindleImport,
        search: { createSelectionController },
    } = useUICapabilities()
    const deviceInfo = props.deviceInfo
    const isSidebarDashboard = props.context === 'sidebar'
    const dashboardContext = props.context ?? 'dashboard'
    const dashboardOverlaySidebarPosition: 'left' | 'right' = 'left'
    const isForceMobile = props.forceMobile === true
    const viewportSize = getDashboardViewportSize({
        deviceInfo,
        previewViewportHeight: props.previewViewportHeight,
        previewViewportWidth: props.previewViewportWidth,
    })
    const { orientation: dashboardOrientation, viewType: dashboardViewType } =
        getDashboardViewState({
            deviceInfo,
            forceMobile: isForceMobile,
            viewportHeight: viewportSize.height,
            viewportWidth: viewportSize.width,
        })
    const isMobilePhone = dashboardViewType === 'mobilePhone'
    const isNativeDesktopPresentation =
        deviceInfo.isMobileAppWebView && deviceInfo.presentation === 'web'
    const shouldUseSingleRouteLayout =
        !isNativeDesktopPresentation &&
        viewportSize.width < DASHBOARD_SINGLE_ROUTE_MAX_WIDTH
    // On a narrow web dashboard the add/Library/menu bar sits at the top and the search toolbar at the bottom.
    const hasMobileTopBar =
        shouldUseSingleRouteLayout && dashboardContext !== 'sidebar'
    const shouldUseReferenceSearchMobileSheet =
        shouldUseSingleRouteLayout && dashboardContext !== 'sidebar'
    const initialPrimaryColumn = props.initialSurfaceLayoutState.primaryColumn
    const initialSecondaryColumn = shouldUseSingleRouteLayout
        ? null
        : props.initialSurfaceLayoutState.secondaryColumn
    const initialFocusedColumn =
        props.initialSurfaceLayoutState.focusedColumn ===
            initialPrimaryColumn ||
        props.initialSurfaceLayoutState.focusedColumn === initialSecondaryColumn
            ? props.initialSurfaceLayoutState.focusedColumn
            : initialPrimaryColumn
    const ownedLogicInputs6: DashboardProps = {
        ...props,
        dashboardViewType,
        initialActiveSidebarState: props.initialActiveSidebarState,
        initialDashboardSideColumnWidth: props.initialDashboardSideColumnWidth,
        initialRoute: props.initialRoute,
        currentUserId: props.userId,
    }
    const { logic, state } = useLogic({
        LogicClass: DashboardLogic,
        deps: {
            services: props.services,
            bgModules: props.bgModules,
            storage: props.storage,
            globalLogic: props.globalLogic,
        },
        inputs: ownedLogicInputs6,
    })
    const {
        columnsLogic,
        columnsState,
        navigationLogic,
        navigationState,
        openersLogic,
        openersState,
    } = useDashboardRoutes({
        props,
        logic,
        dashboardContext,
        createSelectionController,
        isMobilePhone,
        viewportWidth: viewportSize.width,
        shouldUseSingleRouteLayout,
        initialPrimaryColumn,
        initialSecondaryColumn,
        initialFocusedColumn,
    })
    const {
        askSearchMode,
        primaryColumn,
        secondaryColumn,
        isResizing,
        mountedRouteOrder,
        hasResolvedInitialRoute,
        activeSidebarRoute,
        secondaryColumnSidebarOpenColumn,
        isSettingsOverlayRequested,
        shouldForceNotesRoutePresentation,
    } = columnsState
    const {
        searchQuerySeed,
        searchViewFilterSeed,
        searchLibrarySourceSeed,
        searchResetSeed,
        searchDefinitionSeed,
        focusSearchInputRequestKey,
        activeAgentSessionId,
        searchSelectionController,
    } = navigationState
    const {
        isViewsEditorHostMounted,
        viewsRouteOpenRequest,
        settingsSearchQuery,
        settingsInitialRoute,
        transcriptContent,
    } = openersState
    const {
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
    } = getDashboardRouteVisibility({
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
    })
    const {
        selectedOverlayContentTitle,
        hasInstalledExtension,
        hasCompletedFirstFrame,
        kindleImportContentEntitySet,
    } = useDashboardBootEffects({
        kindleImport,
        props,
        selectedOverlayTitleContentId,
        benchmark,
        initialColumns: initialSecondaryColumn
            ? [initialPrimaryColumn, initialSecondaryColumn]
            : [initialPrimaryColumn],
        isSearchActive:
            visibleActiveRoute === 'search' ||
            (!shouldUseSingleRouteLayout &&
                (primaryColumn === 'search' || secondaryColumn === 'search')),
        // The mobile top bar opens the sheet; else the action bar has the popup.
        accountMenuVariant: hasMobileTopBar
            ? 'sheet'
            : props.hideActionBar === true
              ? null
              : 'popup',
    })
    const onboardingPath = globalState.user?.onboardingPath
    const shouldShowOnboardingResumeOverlay =
        dashboardContext !== 'sidebar' &&
        onboardingPath?.progress?.[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] !=
            null &&
        onboardingPath.progress.questionnaire != null &&
        onboardingPath.progress.onboarding_complete == null &&
        onboardingPath.status !== 'aborted' &&
        !isOnboardingOverlayHidden(onboardingPath) &&
        hasInstalledExtension
    const { logic: overlaysLogic, state: overlaysState } = useDashboardOverlays(
        {
            props,
            logic,
            columnsLogic,
            openersLogic,
            dashboardContext,
            activeOverlayType,
        },
    )
    // Callback refs are read apart from the Logic, so the compiler does not
    // treat the Logic itself as a ref.
    const { setSettingsHandle } = overlaysLogic
    const {
        isMobileAccountMenuOpen,
        isMobileAccountMenuFullHeight,
        referenceSearchRequest,
        showUnsavedSettingsPrompt,
        isSavingSettingsBeforeClose,
    } = overlaysState
    const {
        availableSurfaceStackWidth,
        sideColumnWidth,
        effectiveActiveSidebarMode,
        shouldForceActiveSidebarOverlay,
        focusedColumn,
        activeActionModes,
        effectiveIsActiveSidebarDockedInline,
    } = getDashboardRouteLayout({
        askSearchMode,
        secondaryColumn,
        state,
        dashboardContext,
        isMobilePhone,
        viewportWidth: viewportSize.width,
    })
    const { attach: setDashboardContainerElement } =
        overlaysLogic.dashboardContainer
    const dashboardContainerElement = useDomHost(
        overlaysLogic.dashboardContainer,
        activeOverlayType != null ||
            shouldRenderNotesAsSheet ||
            (shouldUseSingleRouteLayout &&
                (isMobileAccountMenuOpen || referenceSearchRequest != null)),
    )
    const dashboardSidebarHostElement = useDomHost(
        overlaysLogic.dashboardSidebarHost,
        shouldShowDashboardSidebar &&
            (state.activeSidebarIsOpen ||
                state.activeSidebarShouldAnimate ||
                hasCompletedFirstFrame),
    )
    const secondaryColumnSidebarHostElement = useDomHost(
        overlaysLogic.secondaryColumnSidebarHost,
        secondaryColumnSidebarOpenColumn != null ||
            (shouldShowDashboardSidebar &&
                secondaryColumn != null &&
                hasCompletedFirstFrame),
    )
    const { logic: editorCommandsLogic } = useLogic({
        LogicClass: DashboardEditorCommandsLogic,
        deps: { services: { logger: uiContext.services.logger } },
        inputs: {
            resolveEditorId: (request) =>
                resolveDashboardEditorCommandEditorId(
                    props.globalLogic,
                    request,
                ),
            getEditor: (editorId) => props.globalLogic.getEditor(editorId),
            getPendingEditorCommands: (editorId) =>
                props.globalLogic.getPendingEditorCommands(editorId),
            enqueuePendingEditorCommand: (editorId, request) =>
                props.globalLogic.enqueuePendingEditorCommand(
                    editorId,
                    request,
                ),
            getCurrentContentEntityId: () =>
                props.globalLogic.state.currentContentEntity,
            hasActiveAgentSession: () =>
                navigationLogic.state.activeAgentSessionId != null,
            isInitialRouteResolved: columnsLogic.isInitialRouteResolved,
            openAgentChatRoute: navigationLogic.openAgentChatRoute,
            openSearchRoute: navigationLogic.openSearchRoute,
            shouldBlockAgentChat: navigationLogic.shouldBlockAgentChat,
            openNotesRoute: openersLogic.openNotesRoute,
            events: props.events,
            initialEventBatch: props.initialEventBatch,
            dashboardContext,
            initialFocusedColumn,
            initialRouteThreadRequest: props.initialRouteThreadRequest,
            shouldStartActionBarOnly: props.shouldStartActionBarOnly,
            hasResolvedInitialRoute,
        },
    })
    useDashboardInPageMcpHandlers({
        props,
        navigationLogic,
        openersLogic,
        dashboardContext,
    })
    const { openSearchRoute, syncAgentSessionRoute, selectUnifiedMode } =
        navigationLogic
    const {
        openNotesRoute,
        openSettingsRoute,
        openNotesOverlayOrRoute,
        openViewsEditorOverlay,
        clearViewsRouteOpenRequest,
        handleDashboardRouteRequest,
        viewNoteRoute,
    } = openersLogic
    const {
        executeDashboardEditorCommand,
        addViewToAIChat,
        addMentionToDashboardEditor,
        openAgentChatWithQuery,
    } = editorCommandsLogic
    const surfacePlacementParams = {
        dashboardContext,
        visibleActiveRoute,
        shouldUseSingleRouteLayout,
        shouldRenderSettingsAsMobileOverlay,
        shouldRenderNotesAsSheet,
        primaryColumn,
        secondaryColumn,
    }
    const getSurfacePlacement = (route: DashboardStackRoute) =>
        getDashboardSurfacePlacement(route, surfacePlacementParams)
    const controlledSidebarState: ControlledDashboardSidebarState = {
        isOpen: state.activeSidebarIsOpen,
        mode: isMobilePhone ? 'overlay' : effectiveActiveSidebarMode,
        width: state.activeSidebarWidth,
        onPreviewOpen: logic.previewActiveSidebarOverlay,
        onToggleLocked: logic.toggleActiveSidebarLocked,
        onToggleOpen: shouldForceActiveSidebarOverlay
            ? columnsLogic.toggleActiveSidebarOverlay
            : logic.toggleActiveSidebarInCurrentMode,
        onMouseEnter: logic.markActiveSidebarPointerEntered,
        onMouseLeave:
            effectiveActiveSidebarMode === 'overlay'
                ? logic.closeActiveSidebarOverlayPreview
                : undefined,
    }
    const {
        setSurfaceStackElement,
        openSecondaryColumnSidebarPreview,
        toggleSecondaryColumnSidebar,
        markSecondaryColumnSidebarPointerEntered,
        closeSecondaryColumnSidebarOverlayPreview,
    } = columnsLogic
    const getSecondaryColumnSidebarState = (
        type: ColumnType,
    ): ControlledDashboardSidebarState => ({
        isOpen: secondaryColumnSidebarOpenColumn === type,
        mode: 'overlay',
        onPreviewOpen: () => openSecondaryColumnSidebarPreview(type),
        onToggleLocked: () => toggleSecondaryColumnSidebar(type),
        onToggleOpen: () => toggleSecondaryColumnSidebar(type),
        onMouseEnter: () => markSecondaryColumnSidebarPointerEntered(type),
        onMouseLeave: () => closeSecondaryColumnSidebarOverlayPreview(type),
    })
    const sharedSidebarColumn =
        secondaryColumn == null ? focusedColumn : primaryColumn
    const getColumnSidebarConfig = (type: ColumnType) => {
        const target = getDashboardColumnSidebarTarget(type, {
            shouldShowDashboardSidebar,
            activeRoute: state.activeRoute,
            primaryColumn,
            secondaryColumn,
            focusedColumn,
        })
        return target === 'secondary'
            ? {
                  controlledState: getSecondaryColumnSidebarState(type),
                  hostElement: secondaryColumnSidebarHostElement,
              }
            : target === 'shared'
              ? {
                    controlledState: controlledSidebarState,
                    hostElement: dashboardSidebarHostElement,
                }
              : { controlledState: undefined, hostElement: null }
    }
    const renderSecondaryColumnSidebarOverlay = (type: ColumnType) => {
        if (
            !shouldShowDashboardSidebar ||
            secondaryColumn == null ||
            type !== secondaryColumn
        ) {
            return null
        }
        return (
            <DashboardSecondaryColumnSidebarOverlay
                type={type}
                isOpen={secondaryColumnSidebarOpenColumn === type}
                sideColumnWidth={sideColumnWidth}
                filterPosition={dashboardOverlaySidebarPosition}
                shouldAnimate={state.activeSidebarShouldAnimate}
                hostRef={overlaysLogic.secondaryColumnSidebarHost.attach}
                onToggleOpen={() => toggleSecondaryColumnSidebar(type)}
                onMouseEnter={() =>
                    markSecondaryColumnSidebarPointerEntered(type)
                }
                onMouseLeave={() =>
                    closeSecondaryColumnSidebarOverlayPreview(type)
                }
            />
        )
    }
    const searchFilterRailSidebarState =
        dashboardContext !== 'sidebar' && !shouldUseSingleRouteLayout
            ? getColumnSidebarConfig('search').controlledState
            : undefined
    const renderColumn = (type: ColumnType) => {
        const placement = getSurfacePlacement(type)
        const isFocused = type === focusedColumn
        const sidebarConfig = getColumnSidebarConfig(type)
        if (type === 'search') {
            return (
                <DashboardSearchColumnRouteSurface
                    key="search"
                    dashboardProps={props}
                    logic={logic}
                    placement={placement}
                    sideColumnWidth={sideColumnWidth}
                    isFocused={isFocused}
                    isResizing={isResizing}
                    dashboardContext={dashboardContext}
                    isForceMobile={isForceMobile}
                    hasMobileTopBar={hasMobileTopBar}
                    topBarActionsHost={overlaysLogic.mobileTopBarTrailingHost}
                    topBarLeadingHost={overlaysLogic.mobileTopBarLeadingHost}
                    dashboardOrientation={dashboardOrientation}
                    dashboardViewType={dashboardViewType}
                    dashboardViewportWidth={viewportSize.width}
                    filterPosition={dashboardOverlaySidebarPosition}
                    controlledSidebarState={sidebarConfig.controlledState}
                    sidebarHostElement={sidebarConfig.hostElement}
                    hideSearchFilterToggleButton={
                        searchFilterRailSidebarState != null
                    }
                    searchQuerySeed={searchQuerySeed}
                    searchViewFilterSeed={searchViewFilterSeed}
                    searchLibrarySourceSeed={searchLibrarySourceSeed}
                    searchResetSeed={searchResetSeed}
                    searchDefinitionSeed={searchDefinitionSeed}
                    focusSearchInputRequestKey={focusSearchInputRequestKey}
                    currentContentEntityId={
                        isSidebarDashboard ? currentContentEntityId : undefined
                    }
                    kindleImportContentEntitySet={kindleImportContentEntitySet}
                    selectionController={searchSelectionController}
                    onFileDrop={handleFileDrop}
                    onReferenceSearchStateChange={
                        overlaysLogic.setReferenceSearchRequest
                    }
                    onFiltersToggle={ignoreSearchFiltersToggle}
                    onOpenNotesOverlayOrRoute={openNotesOverlayOrRoute}
                    onOpenViewsEditor={openViewsEditorOverlay}
                    onOpenAsk={openAgentChatWithQuery}
                    onAddViewToAIChat={addViewToAIChat}
                />
            )
        }
        const columnAvailableWidth =
            placement === 'secondary'
                ? sideColumnWidth
                : secondaryColumn == null
                  ? availableSurfaceStackWidth
                  : Math.max(
                        0,
                        availableSurfaceStackWidth -
                            sideColumnWidth -
                            DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH,
                    )
        return (
            <DashboardAIChatRouteSurface
                key="ai-chat"
                dashboardProps={props}
                logic={logic}
                placement={placement}
                sideColumnWidth={sideColumnWidth}
                isFocused={isFocused}
                isResizing={isResizing}
                dashboardContext={dashboardContext}
                dashboardViewType={dashboardViewType}
                isMobilePhone={isMobilePhone}
                hasMobileTopBar={hasMobileTopBar}
                topBarActionsHost={overlaysLogic.mobileTopBarTrailingHost}
                topBarLeadingHost={overlaysLogic.mobileTopBarLeadingHost}
                columnAvailableWidth={columnAvailableWidth}
                activeAgentSessionId={activeAgentSessionId}
                sidebarControlledState={sidebarConfig.controlledState}
                sidebarHostElement={sidebarConfig.hostElement}
                isSharedSidebarControlledState={
                    sidebarConfig.controlledState === controlledSidebarState
                }
                onFileDrop={handleFileDrop}
                onAgentSessionChange={syncAgentSessionRoute}
                onReferenceSearchStateChange={
                    overlaysLogic.setReferenceSearchRequest
                }
            />
        )
    }
    const renderNotesRouteSurface = () => {
        if (!state.showNotes || selectedNotesContentId == null) {
            return null
        }
        return (
            <DashboardNotesRouteSurface
                key="notes"
                logic={logic}
                globalLogic={props.globalLogic}
                dashboardContext={dashboardContext}
                placement={getSurfacePlacement('notes')}
                sideColumnWidth={sideColumnWidth}
                selectedNotesContentId={selectedNotesContentId}
                selectedOverlayContentTitle={selectedOverlayContentTitle}
                dashboardViewType={dashboardViewType}
                onReferenceSearchStateChange={
                    overlaysLogic.setReferenceSearchRequest
                }
                onOpenSearchRoute={openSearchRoute}
            />
        )
    }
    const renderTranscriptRouteSurface = () => (
        <DashboardTranscriptRouteSurface
            key="transcript"
            dashboardProps={props}
            placement={getSurfacePlacement('transcript')}
            sideColumnWidth={sideColumnWidth}
            transcriptContent={transcriptContent}
        />
    )
    const renderStackRoute = (route: DashboardStackRoute) =>
        isDashboardColumnStackRoute(route)
            ? renderColumn(route)
            : route === 'notes'
              ? shouldRenderNotesAsSheet
                  ? null
                  : renderNotesRouteSurface()
              : renderTranscriptRouteSurface()
    const renderedRouteOrder = [
        ...mountedRouteOrder,
        ...(shouldRenderSettingsAsMobileOverlay &&
        !mountedRouteOrder.includes('search')
            ? (['search'] as const)
            : []),
        ...(shouldRenderNotesAsSheet &&
        !mountedRouteOrder.includes(primaryColumn)
            ? [primaryColumn]
            : []),
        ...(shouldRenderNotesAsRoute && !mountedRouteOrder.includes('notes')
            ? (['notes'] as const)
            : []),
        ...(shouldRenderTranscriptAsRoute &&
        !mountedRouteOrder.includes('transcript')
            ? (['transcript'] as const)
            : []),
    ]
    const renderStackRouteSurface = (route: DashboardStackRoute) => {
        const surface = renderStackRoute(route)
        if (dashboardContext !== 'sidebar' || surface == null) {
            return surface
        }
        return (
            <KeepAliveActivity
                key={route}
                hidden={
                    props.isSidebarRouteActivityVisible === false ||
                    getSurfacePlacement(route) === 'hidden'
                }
            >
                {surface}
            </KeepAliveActivity>
        )
    }
    const { dashboardWidth, dashboardHeight } = getDashboardSize(
        props,
        dashboardContext,
    )
    const actionBarActiveRoute =
        dashboardContext === 'sidebar'
            ? (visibleActiveRoute ?? undefined)
            : state.activeRoute
    const {
        closeActiveSidebarRoute,
        openSettingsFromMobileAccountMenu,
        closeReferenceSearch,
        discardUnsavedSettingsAndClose,
        saveUnsavedSettingsAndClose,
        closeActiveOverlay,
        shouldCloseActiveOverlay,
    } = overlaysLogic
    const { fileDropLogic, fileDropState } = useDashboardFileDrop({
        props,
        logic,
        isFileDragActive: state.isFileDragActive,
    })
    const { isFileDropOverlayOpen, droppedKindleImport } = fileDropState
    const {
        handleFileDrop,
        handleFileDragEnter,
        handleFileDragOver,
        handleFileDragLeave,
        openFileDropOverlay,
        closeFileDropOverlay,
        openFilePicker,
        handleFilePickerChange,
        setFilePickerInput,
    } = fileDropLogic
    useDashboardEventRouting({
        handleDashboardRouteRequest,
        openNotesRoute,
        canConsumeDashboardBack,
        logic,
        openSearchRoute,
        addMentionToDashboardEditor,
        executeDashboardEditorCommand,
        viewNoteRoute,
        dashboardContext,
        props,
        deviceInfo,
    })
    return (
        <OpenSearchResultSurfaceContext.Provider
            value={{ displayContext: 'dashboard', dashboardViewType }}
        >
            <div
                onDragEnter={handleFileDragEnter}
                onDragOver={handleFileDragOver}
                onDragLeave={handleFileDragLeave}
                onDrop={handleFileDrop}
                ref={setDashboardContainerElement}
                className={cn(
                    'flex relative isolate w-(--dashboard-container-width) h-(--dashboard-container-height) box-border text-foreground overflow-hidden',
                    dashboardContext === 'sidebar'
                        ? 'flex-row-reverse'
                        : 'flex-row',
                )}
                style={
                    {
                        '--dashboard-container-width': `${dashboardWidth || '100vw'}`,
                        '--dashboard-container-height': `${dashboardHeight || '100dvh'}`,
                        paddingTop: props.isLandingDemoBannerVisible
                            ? isMobilePhone
                                ? '64px'
                                : '48px'
                            : undefined,
                        ...(isResizing
                            ? {
                                  userSelect: 'none' as const,
                                  cursor: 'ew-resize' as const,
                              }
                            : {}),
                    } as CSSProperties
                }
            >
                {!(isSidebarDashboard && props.hideActionBar) && (
                    <div
                        data-testid="dashboard-dotted-background"
                        className={
                            'absolute inset-0 pointer-events-none -z-1 bg-background'
                        }
                    />
                )}
                {props.isLandingDemoBannerVisible ? (
                    <DashboardLandingDemoBanner
                        isSignupPending={props.isLandingDemoSignupPending}
                        onSignup={props.onLandingDemoSignup}
                    />
                ) : null}
                {props.hideActionBar !== true &&
                    (dashboardContext === 'sidebar' ||
                        !shouldUseSingleRouteLayout) && (
                        <DashboardActionBar
                            activeMode={askSearchMode}
                            activeModes={activeActionModes}
                            activeRoute={actionBarActiveRoute}
                            legalPageQuery={legalPageQuery}
                            onCloseActiveSidebarRoute={
                                activeSidebarRoute != null
                                    ? closeActiveSidebarRoute
                                    : undefined
                            }
                            onOpenSettings={() => openSettingsRoute()}
                            onOpenFileDropOverlay={openFileDropOverlay}
                            onCreateView={() =>
                                openViewsEditorOverlay({
                                    createDraft: {},
                                })
                            }
                            onLogout={() => logic.logout()}
                            onCloseMode={columnsLogic.closeUnifiedMode}
                            onSelectMode={selectUnifiedMode}
                            canOpenSideColumn={!shouldUseSingleRouteLayout}
                            isMobile={isMobilePhone}
                            shouldUseMobileSafeArea={
                                isMobilePhone ||
                                deviceInfo.presentation === 'touch'
                            }
                            hasInstalledExtension={hasInstalledExtension}
                            context={dashboardContext}
                            showAskAction={dashboardContext === 'sidebar'}
                            showAddContentAction
                            searchFilterSidebar={
                                searchFilterRailSidebarState != null
                                    ? {
                                          isOpen: searchFilterRailSidebarState.isOpen,
                                          onToggleOpen:
                                              searchFilterRailSidebarState.onToggleOpen,
                                      }
                                    : undefined
                            }
                            sidebarShellState={
                                props.sidebarShellState
                                    ? {
                                          ...props.sidebarShellState,
                                          headerActions:
                                              props.sidebarShellState
                                                  .headerActions ??
                                              props.sidebarHeaderActions,
                                      }
                                    : undefined
                            }
                        />
                    )}
                {(state.isFileDragActive || isFileDropOverlayOpen) && (
                    <DashboardFileDropOverlay
                        shadowRoot={uiContext.shadowRoot}
                        isDragActive={state.isFileDragActive}
                        isOpen={isFileDropOverlayOpen}
                        dashboardContext={dashboardContext}
                        isMobilePhone={isMobilePhone}
                        filePickerInputHolder={setFilePickerInput}
                        onClose={closeFileDropOverlay}
                        onOpenFilePicker={openFilePicker}
                        onFilePickerChange={handleFilePickerChange}
                        onDragEnter={handleFileDragEnter}
                        onDragOver={handleFileDragOver}
                        onDragLeave={handleFileDragLeave}
                        onDrop={handleFileDrop}
                    />
                )}
                <div
                    className={
                        'relative flex min-h-0 min-w-0 flex-1 overflow-hidden'
                    }
                    style={
                        {
                            // The mobile top bar floats over the routes without a background. Search results and the AI chat slide
                            // under it and offset their own start; every other route starts below it.
                            paddingTop:
                                hasMobileTopBar &&
                                !(['search', 'agent-chat'] as const).some(
                                    (route) =>
                                        route ===
                                        (shouldRenderNotesAsSheet
                                            ? primaryColumn
                                            : state.activeRoute),
                                )
                                    ? 'calc(60px + env(safe-area-inset-top, 0px))'
                                    : undefined,
                            // In the reader sidebar the icon rail sits on the right, so an overlay sidebar on the left keeps the 10px edge gap.
                            ...(dashboardContext === 'sidebar'
                                ? {
                                      '--memex-dashboard-overlay-sidebar-left-offset':
                                          '10px',
                                  }
                                : {}),
                        } as CSSProperties
                    }
                >
                    {shouldShowDashboardSidebar && (
                        <DashboardSharedSidebarColumn
                            filterPosition={dashboardOverlaySidebarPosition}
                            isOpen={state.activeSidebarIsOpen}
                            mode={effectiveActiveSidebarMode}
                            isDockedInline={
                                effectiveIsActiveSidebarDockedInline
                            }
                            width={state.activeSidebarWidth}
                            isResizing={isResizing}
                            shouldAnimate={state.activeSidebarShouldAnimate}
                            outsideClickLayerTestId={
                                sharedSidebarColumn === 'agent-chat'
                                    ? 'ai-chat-history-sidebar-outside-click-layer'
                                    : 'search-filter-sidebar-outside-click-layer'
                            }
                            hostRef={overlaysLogic.dashboardSidebarHost.attach}
                            onToggleOpen={
                                shouldForceActiveSidebarOverlay
                                    ? columnsLogic.toggleActiveSidebarOverlay
                                    : logic.toggleActiveSidebarInCurrentMode
                            }
                            onToggleMode={
                                shouldForceActiveSidebarOverlay || isMobilePhone
                                    ? undefined
                                    : logic.toggleActiveSidebarMode
                            }
                            onMouseEnter={logic.markActiveSidebarPointerEntered}
                            onMouseLeave={
                                effectiveActiveSidebarMode === 'overlay'
                                    ? logic.closeActiveSidebarOverlayPreview
                                    : undefined
                            }
                            onWidthChange={logic.setActiveSidebarWidth}
                            onResizeStart={() =>
                                columnsLogic.setIsResizing(true)
                            }
                            onResizeEnd={(width) => {
                                logic.persistActiveSidebarWidth(width)
                                columnsLogic.setIsResizing(false)
                            }}
                        />
                    )}
                    <div
                        data-testid="dashboard-surface-stack"
                        ref={setSurfaceStackElement}
                        className={
                            'relative flex-auto w-full min-w-0 min-h-0 overflow-hidden'
                        }
                    >
                        {renderedRouteOrder.map(renderStackRouteSurface)}
                        {secondaryColumn != null &&
                            renderSecondaryColumnSidebarOverlay(
                                secondaryColumn,
                            )}
                        {secondaryColumn != null && (
                            <div
                                aria-label="Resize dashboard columns"
                                data-testid="dashboard-column-resize-handle"
                                role="separator"
                                tabIndex={0}
                                onPointerDown={columnsLogic.startColumnResize}
                                className={
                                    'absolute top-0 bottom-0 right-(--dashboard-column-resize-handle-right) w-(--dashboard-column-resize-handle-width) z-3 cursor-ew-resize touch-none flex items-stretch justify-center'
                                }
                                style={
                                    {
                                        '--dashboard-column-resize-handle-right': `${`${sideColumnWidth}px`}`,
                                        '--dashboard-column-resize-handle-width': `${DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH}px`,
                                    } as CSSProperties
                                }
                            />
                        )}
                    </div>
                </div>
                {shouldUseSingleRouteLayout &&
                    dashboardContext !== 'sidebar' && (
                        <DashboardMobileActionFooter
                            activeMode={
                                shouldRenderNotesAsRoute &&
                                !shouldRenderNotesAsSheet
                                    ? null
                                    : askSearchMode
                            }
                            isMobileAppWebView={deviceInfo.isMobileAppWebView}
                            onSelectMode={selectUnifiedMode}
                            onOpenFileDropOverlay={openFileDropOverlay}
                            onCreateView={() =>
                                openViewsEditorOverlay({
                                    createDraft: {},
                                })
                            }
                            onOpenSettings={() =>
                                overlaysLogic.setIsMobileAccountMenuOpen(true)
                            }
                            setLeadingHostElement={
                                overlaysLogic.mobileTopBarLeadingHost.attach
                            }
                            setTrailingHostElement={
                                overlaysLogic.mobileTopBarTrailingHost.attach
                            }
                        />
                    )}
                {shouldRenderNotesAsSheet && (
                    <DashboardMobileSheet
                        isOpen
                        ariaLabel="Notes"
                        portalContainer={dashboardContainerElement}
                        panelHeight="95vh"
                        scrollable={false}
                        onClose={() =>
                            selectUnifiedMode(
                                getDashboardColumnActionMode(primaryColumn),
                                {
                                    openInSideColumn: false,
                                    preserveSearchSource: true,
                                },
                            )
                        }
                        shouldClose={() => !logic.isNotesEditorDirty()}
                    >
                        {/* The top inset clears the sheet's drag bar. */}
                        <div className="absolute inset-x-0 top-6 bottom-0">
                            {renderNotesRouteSurface()}
                        </div>
                    </DashboardMobileSheet>
                )}
                {shouldUseSingleRouteLayout && isMobileAccountMenuOpen && (
                    <DashboardMobileSheet
                        isOpen
                        ariaLabel="Account menu"
                        portalContainer={dashboardContainerElement}
                        panelHeight={
                            isMobileAccountMenuFullHeight ? '95vh' : undefined
                        }
                        scrollable={false}
                        onClose={() =>
                            overlaysLogic.setIsMobileAccountMenuOpen(false)
                        }
                    >
                        <DashboardAccountMenuSheetBody
                            legalPageQuery={legalPageQuery}
                            onClose={() =>
                                overlaysLogic.setIsMobileAccountMenuOpen(false)
                            }
                            onOpenSettings={openSettingsFromMobileAccountMenu}
                            onLogout={() => logic.logout()}
                            onFullHeightChange={
                                overlaysLogic.setIsMobileAccountMenuFullHeight
                            }
                        />
                    </DashboardMobileSheet>
                )}
                {shouldUseReferenceSearchMobileSheet &&
                    referenceSearchRequest != null && (
                        <DashboardReferenceSearchMobileSheet
                            request={referenceSearchRequest}
                            portalContainer={dashboardContainerElement}
                            dashboardOrientation={dashboardOrientation}
                            dashboardViewType={dashboardViewType}
                            dashboardViewportWidth={viewportSize.width}
                            onClose={closeReferenceSearch}
                        />
                    )}
                {isViewsEditorHostMounted ? (
                    <DashboardViewsEditorHost
                        dashboardProps={props}
                        openRequest={viewsRouteOpenRequest}
                        onOpenRequestHandled={clearViewsRouteOpenRequest}
                    />
                ) : null}
                {!shouldUseReferenceSearchMobileSheet &&
                    referenceSearchRequest != null && (
                        <DashboardReferenceSearchDialog
                            request={referenceSearchRequest}
                            dashboardProps={props}
                            dashboardOrientation={dashboardOrientation}
                            dashboardViewType={dashboardViewType}
                            dashboardViewportWidth={viewportSize.width}
                            onClose={closeReferenceSearch}
                        />
                    )}
                {showUnsavedSettingsPrompt && (
                    <DashboardUnsavedSettingsDialog
                        isOpen={showUnsavedSettingsPrompt}
                        isSaving={isSavingSettingsBeforeClose}
                        onClose={overlaysLogic.closeUnsavedSettingsPrompt}
                        onDiscard={discardUnsavedSettingsAndClose}
                        onSave={() => {
                            void saveUnsavedSettingsAndClose()
                        }}
                    />
                )}
                {droppedKindleImport != null && (
                    <DashboardDroppedKindleImportDialog
                        droppedKindleImport={droppedKindleImport}
                        onClose={fileDropLogic.closeDroppedKindleImport}
                    />
                )}
                {shouldShowOnboardingResumeOverlay ? (
                    <OnboardingResumeOverlay />
                ) : null}
                {dashboardContext !== 'sidebar' ? (
                    <SaveAnywherePrompt
                        hasInstalledExtension={hasInstalledExtension}
                        isAskVisible={
                            askSearchMode === 'ask' ||
                            primaryColumn === 'agent-chat' ||
                            secondaryColumn === 'agent-chat' ||
                            state.activeRoute === 'agent-chat'
                        }
                        isMobileLayout={
                            isMobilePhone || shouldUseSingleRouteLayout
                        }
                    />
                ) : null}
                {activeOverlayType === 'settings' && (
                    <DashboardSettingsOverlay
                        shadowRoot={uiContext.shadowRoot}
                        dashboardContext={dashboardContext}
                        shouldUseSettingsSheet={
                            shouldUseDashboardSettingsOverlaySheet
                        }
                        portalContainer={dashboardContainerElement}
                        settingsHandleHolder={setSettingsHandle}
                        settingsSearchQuery={settingsSearchQuery}
                        settingsInitialRoute={settingsInitialRoute}
                        onClose={closeActiveOverlay}
                        shouldClose={shouldCloseActiveOverlay}
                    />
                )}
                {activeOverlayType != null &&
                    activeOverlayType !== 'settings' && (
                        <DashboardRouteOverlays
                            dashboardProps={props}
                            logic={logic}
                            activeOverlayType={activeOverlayType}
                            shouldUseSingleRouteLayout={
                                shouldUseSingleRouteLayout
                            }
                            selectedNotesContentId={selectedNotesContentId}
                            selectedOverlayContentTitle={
                                selectedOverlayContentTitle
                            }
                            dashboardViewType={dashboardViewType}
                            portalContainer={dashboardContainerElement}
                            transcriptContent={transcriptContent}
                            onClose={closeActiveOverlay}
                            shouldClose={shouldCloseActiveOverlay}
                        />
                    )}
                {dashboardContext === 'dashboard' ? (
                    <>
                        <DashboardFullScreenOverlayHost
                            isMobilePhone={isMobilePhone || hasMobileTopBar}
                        />
                        <DashboardSaveNotificationHost />
                    </>
                ) : null}
            </div>
        </OpenSearchResultSurfaceContext.Provider>
    )
}
