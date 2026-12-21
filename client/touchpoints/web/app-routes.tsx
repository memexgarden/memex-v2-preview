import {
    AUTH_PATH,
    CHECKOUT_PATH,
    DASHBOARD_PATH,
} from '@/features/app-entry-points/paths'
import { MEMEX_ADMIN_SETTINGS_PATH } from '@app/common/features/self-hosting/endpoints'
import { getPublicWebApp } from './public-frontend-app'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { MessagePanel } from '@/features/core/ui/registry/message-panel/message-panel'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import type { App } from '@/features/core/types'
import {
    DASHBOARD_SETUP_OPTIONS,
    type DashboardBoot,
    captureWebsiteSetupError,
    loadDashboardModule,
    getWebsiteContextApp,
    startWebsiteContextApp,
    startWebsiteGlobalLogic,
} from './frontend-app'
import { Suspense, lazy, useEffect, type FC, type ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    BrowserRouter,
    Navigate,
    Route,
    Routes,
    useLocation,
    useNavigate,
    useParams,
} from 'react-router-dom'
import { ThemeProvider } from '@/features/ui-theme/provider'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import {
    ExtUIContextProvider,
    useUIContext,
} from '@/ui-scripts/context-provider'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { ScrollToTop } from './features/navigation/ui/scroll-to-top'
import type { OptionsContextType } from '@/options-script/types'
import {
    buildSharedAskPath,
    buildSharedExternalUrlPath,
    buildSharedReadPath,
    getViewerToolModeForSharedLinkMode,
    parseSharedLinkUrl,
    type SharedLinkUrlTarget,
} from '@app/common/features/sharing/shared-link-url'
import {
    getDashboardQuery,
    getInitialDashboardRouteFromPathname,
    getInitialWebsiteTheme,
} from './app-routes-helpers'
import { isForcedMobileDashboard } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { getDashboardHistoryRouteState } from '@/features/dashboard/history-state'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { buildAuthRedirectPath } from '@/features/auth/utils/post-auth-path'
import { ErrorBox } from '@/features/in-page-ui/ui/error-box'
import { getLandingDemoContentConfigForOrigin } from './website/features/landing-page/demo-content'
import {
    LANDING_DEMO_CLOSE_OVERLAY_LAST_BACK_ACTION,
    LANDING_DEMO_CLOSE_OVERLAY_MESSAGE_TYPE,
} from './website/features/landing-page/demo-overlay-constants'
import {
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LandingDemoToast,
    LandingDemoToastProvider,
    getLandingDemoToastFromSearch,
} from './website/features/landing-demo-toast/ui'
import { MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE } from '@/features/mobile-browser/ui/mobile-browser-messages'
import { initializeBrowserDeviceInfoTracking } from '@/features/ui-environment/device-info'
import { SupportChatUnavailableNotification } from '@/features/help/ui/support-chat-unavailable-notification'
import { normalizeTwitterBotDashboardTid } from '@/features/twitter-bot/utils/dashboard-viewer'
import { OPTIMISTIC_SHARED_NAV_EVENT_NAME } from '@/features/sharing/ui/optimistic-shared-navigation'
import {
    OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
    OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
    isObsidianHostedDashboard,
} from '@/features/obsidian/hosted-dashboard'
import {
    getDemoModeFromSearch,
    isAnonymousLandingDemoSearch,
} from '@/features/demo-mode/config'
import {
    ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
    ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    type DemoModeConfig,
} from '@app/common/features/demo-mode/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    DashboardPageLogic,
    NoteCardRouteLogic,
    ReadRouteLogic,
    SearchRouteLogic,
    SharedDashboardResourceRouteLogic,
    ViewRouteLogic,
    WebsiteContextLogic,
    type WebAppRouteModuleLoader,
    type WebsiteContextLogicInputs,
} from './website-entry-logic'
import {
    WebAppInnerLogic,
    WebAppRouteKeyboardShortcutsLogic,
    type WebAppInnerLogicInputs,
} from './web-app-inner-logic'
import {
    getDashboardRouteBoot,
    getWebAppInnerBootState,
} from './web-app-boot-state'

export const AuthPageWrapper = lazy(() =>
    import('./auth-page-wrapper').then((m) => ({ default: m.AuthPageWrapper })),
)
const CheckoutRoute = lazy(() =>
    import('./features/entitlements/ui/checkout-route').then((m) => ({
        default: m.CheckoutRoute,
    })),
)
const ContentViewerLoadingShell = lazy(() =>
    import('@/features/content-viewer/ui/loading-shell').then((m) => ({
        default: m.ContentViewerLoadingShell,
    })),
)
const ObsidianBrowserAuthLaunchPage = lazy(() =>
    import('./obsidian-browser-auth-launch-page').then((m) => ({
        default: m.ObsidianBrowserAuthLaunchPage,
    })),
)
type DashboardModule = typeof import('@/features/dashboard/ui')
type DashboardComponent = DashboardModule['Dashboard']
/** The module of a route that renders no code from another chunk. */
const loadNoRouteModule: WebAppRouteModuleLoader<undefined> = async () =>
    undefined
const GetStartedPage = lazy(() => import('./get-started-route'))
const MigrationPage = lazy(() => import('./migration-page'))
const IntegrationsPage = lazy(() => import('./features/integrations/ui'))
const ContentViewerPage = lazy(() =>
    import('@/features/content-viewer/ui/page').then((m) => ({
        default: m.ContentViewerPage,
    })),
)
const NotesList = lazy(() =>
    import('@/features/notes-list/ui').then((m) => ({
        default: m.NotesList,
    })),
)
const SharedResourcePage = lazy(() => import('./shared-resource-page'))
const SharedResourceInvitePage = lazy(() =>
    import('@/features/sharing/ui/shared-resource-invite-page').then((m) => ({
        default: m.SharedResourceInvitePage,
    })),
)
const SharedInviteRoute = lazy(() =>
    import('@/features/sharing/ui/shared-invite-route').then((m) => ({
        default: m.SharedInviteRoute,
    })),
)
const MobileContentScriptBridgePage = lazy(() =>
    import('./mobile-content-script-bridge').then((m) => ({
        default: m.MobileContentScriptBridgePage,
    })),
)
const ObsidianHostedDashboardSurface = lazy(() =>
    import('./features/obsidian-sidebar-embed/ui').then((m) => ({
        default: m.ObsidianHostedDashboardSurface,
    })),
)
const UpgradeSuccessPage = lazy(() =>
    import('./features/entitlements/ui/upgrade-success').then((m) => ({
        default: m.UpgradeSuccessPage,
    })),
)
const ComponentLibraryPage = lazy(() =>
    import('./component-library-page').then((m) => ({
        default: m.MemexComponentLibraryPage,
    })),
)
const ExtensionPairingPage = lazy(() =>
    import('@/features/self-hosting/web/extension-pairing-page').then((m) => ({
        default: m.ExtensionPairingPage,
    })),
)
initializeBrowserDeviceInfoTracking()
export const LoadingFallback = FullPageLoadingFallback

const loadImportUrlToLibrary = () =>
    import('@/features/content-viewer/import-url-to-library')
export interface WebAppRouteOutletContext {
    context: OptionsContextType
}
const WebAppThemeBridge: FC<{
    context: OptionsContextType
    children: ReactNode
}> = ({ context, children }) => {
    const { globalLogic } = useUIContext()
    const fallbackTheme = (() => getInitialWebsiteTheme())()
    const globalState = useLogicState(globalLogic)
    const colorTheme = globalState.colorTheme ?? fallbackTheme
    return (
        <MemexThemeProvider
            theme={colorTheme}
            defaultTheme={fallbackTheme}
            iconsService={context.services.icons}
        >
            <FontLoader />
            {children}
            <ErrorBox />
        </MemexThemeProvider>
    )
}
const loadWebPlatformSetup = () => import('./web-platform-setup')
interface WebAppWrapperProps<RouteModule> {
    children: (
        routeContext: WebAppRouteOutletContext,
        routeModule: RouteModule,
    ) => ReactNode
    initialBoot?: WebsiteContextLogicInputs<RouteModule>['initialBoot']
    /** Loaded next to the platform; `children` renders once both are there. */
    routeModule: WebAppRouteModuleLoader<RouteModule>
    /** Shown while the platform starts; `null` shows nothing. */
    loadingFallback?: ReactNode
    renderBeforeLoad?: boolean
    setupOptions?: {
        initialTheme?: 'light' | 'dark'
        disableExtensionAuthSync?: boolean
        disableSystemThemeDetection?: boolean
        deferAuthBootstrap?: boolean
        disableAuthBootstrap?: boolean
        skipAuthBootGate?: boolean
        demoMode?: DemoModeConfig | null
        anonymousLandingDemo?: boolean
    }
}
function startRouteContext(context: OptionsContextType): () => void {
    const runtime = startWebsiteContextApp(context)
    startWebsiteGlobalLogic(context)
    return runtime.dispose
}

export function WebAppWrapper<RouteModule>({
    children,
    routeModule,
    initialBoot,
    loadingFallback,
    renderBeforeLoad,
    setupOptions,
}: WebAppWrapperProps<RouteModule>) {
    const setupKey = JSON.stringify({
        disableExtensionAuthSync: setupOptions?.disableExtensionAuthSync,
        disableAuthBootstrap: setupOptions?.disableAuthBootstrap,
        disableSystemThemeDetection: setupOptions?.disableSystemThemeDetection,
        deferAuthBootstrap: setupOptions?.deferAuthBootstrap,
        demoMode: setupOptions?.demoMode,
        anonymousLandingDemo: setupOptions?.anonymousLandingDemo,
        initialTheme: setupOptions?.initialTheme,
    })
    const inputs: WebsiteContextLogicInputs<RouteModule> = {
        initialBoot,
        setupKey,
        loadRouteModule: routeModule,
        setup: async () => {
            const { setupWebPlatformContext } = await loadWebPlatformSetup()
            const demoMode =
                setupOptions?.demoMode ??
                getDemoModeFromSearch(window.location.search, 'dashboard')
            const anonymousLandingDemo =
                setupOptions?.anonymousLandingDemo ??
                isAnonymousLandingDemoSearch(window.location.search)
            return setupWebPlatformContext({
                disableExtensionAuthSync:
                    demoMode != null ||
                    anonymousLandingDemo ||
                    isForcedMobileDashboard(
                        window.location.search,
                        window.location.pathname,
                    ) ||
                    isObsidianHostedDashboard(window.location.search)
                        ? true
                        : setupOptions?.disableExtensionAuthSync,
                ...(setupOptions?.disableSystemThemeDetection !== undefined
                    ? {
                          disableSystemThemeDetection:
                              setupOptions.disableSystemThemeDetection,
                      }
                    : {}),
                initialTheme: setupOptions?.initialTheme,
                deferAuthBootstrap: anonymousLandingDemo
                    ? false
                    : setupOptions?.deferAuthBootstrap,
                disableAuthBootstrap: setupOptions?.disableAuthBootstrap,
                demoMode,
                anonymousLandingDemo,
            })
        },
    }
    const { state: websiteContextState } = useLogic({
        LogicClass: WebsiteContextLogic<RouteModule>,
        deps: {
            startContext: startRouteContext,
            captureSetupError: captureWebsiteSetupError,
        },
        inputs,
    })
    const {
        context,
        routeModule: loadedRouteModule,
        setupState,
        routeModuleState,
    } = websiteContextState
    if (setupState === 'error' || routeModuleState === 'error') {
        return (
            <MessagePanel
                title="Could not load this page"
                subtitle="Reload the page to try again."
            />
        )
    }
    const fallback =
        loadingFallback === undefined ? <LoadingFallback /> : loadingFallback
    if (context == null) {
        return <>{fallback}</>
    }
    // Setup loads the module with the context, so the route waits here only
    // for a module that it declared after setup started.
    const routeContent =
        loadedRouteModule?.load === routeModule
            ? children({ context }, loadedRouteModule.module)
            : fallback
    return (
        <FrontendAppProvider app={getWebsiteContextApp(context)}>
            <ExtUIContextProvider
                {...context}
                globalState={undefined}
                lifecycle={'external'}
            >
                <OptionsContextProvider>
                    <WebAppThemeBridge context={context}>
                        <WebAppInner
                            context={context}
                            blockingLoader={loadingFallback}
                            skipAuthBootGate={setupOptions?.skipAuthBootGate}
                            renderBeforeLoad={renderBeforeLoad}
                        >
                            {routeContent}
                        </WebAppInner>
                    </WebAppThemeBridge>
                </OptionsContextProvider>
            </ExtUIContextProvider>
        </FrontendAppProvider>
    )
}
export const WebPlatformBootBoundary = WebAppWrapper
export const WebAppInner: FC<{
    context: OptionsContextType
    /** Shown in place of the full-page loader while the app loads its user. */
    blockingLoader?: ReactNode
    setBlockingLoaderVisible?: unknown
    skipAuthBootGate?: boolean
    renderBeforeLoad?: boolean
    children: ReactNode
}> = ({
    context,
    blockingLoader,
    children,
    skipAuthBootGate,
    renderBeforeLoad,
}) => {
    const { globalLogic } = useUIContext()
    const globalState = useLogicState(globalLogic)
    const user = globalState.user
    const hasAuthSession = globalState.hasAuthSession
    const loadState = globalState.loadState
    const twitterBotDashboardViewer = globalState.twitterBotDashboardViewer
    const location = useLocation()
    const navigate = useNavigate()
    const webAppInnerInputs: WebAppInnerLogicInputs = {
        auth: context.bgModules.auth,
        bgModules: context.bgModules,
        globalLogic,
        hasAuthSession,
        loadState,
        user,
        pathname: location.pathname,
        search: location.search,
        twitterBotDashboardTid: normalizeTwitterBotDashboardTid(
            location.search,
        ),
        twitterBotDashboardViewer,
        navigate,
        renderBeforeLoad: renderBeforeLoad === true,
    }
    const { state: webAppInnerState } = useLogic({
        LogicClass: WebAppInnerLogic,
        deps: {},
        inputs: webAppInnerInputs,
    })
    const bootState = getWebAppInnerBootState(
        webAppInnerInputs,
        webAppInnerState,
    )
    // Effect: posts the current URL and back state to the React Native web view
    // bridge, so the native shell's navigation controls follow the route.
    useEffect(() => {
        const bridge = (
            window as Window & {
                ReactNativeWebView?: {
                    postMessage?: (message: string) => void
                }
            }
        ).ReactNativeWebView
        if (typeof bridge?.postMessage !== 'function') {
            return
        }
        const historyState = window.history.state as
            | {
                  idx?: unknown
              }
            | null
            | undefined
        const routeUrl = `${window.location.origin}${location.pathname}${location.search}${location.hash}`
        const navigationStatePayload = JSON.stringify({
            type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
            url: routeUrl,
            canGoBack:
                typeof historyState?.idx === 'number' && historyState.idx > 0,
            canGoForward: false,
        })
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
        bridge.postMessage(navigationStatePayload)
    }, [location.pathname, location.search, location.hash])
    const appContent = (
        <>
            <SupportChatUnavailableNotification />
            {webAppInnerState.openPricingState === 'error' && (
                <Alert variant="error">
                    <AlertDescription>
                        {webAppInnerState.openPricingError}
                    </AlertDescription>
                </Alert>
            )}
            {webAppInnerState.twitterClaimNoticeError && (
                <Alert variant="error">
                    <AlertDescription>
                        Could not load the X account notice.
                    </AlertDescription>
                </Alert>
            )}
            {children}
        </>
    )
    if (skipAuthBootGate) {
        return appContent
    }
    if (bootState.redirectToAuth) {
        return (
            <Navigate
                to={bootState.authPath!}
                replace={true}
                state={{ from: location }}
            />
        )
    }
    if (!bootState.renderChildren) {
        return bootState.showBlockingLoader
            ? (blockingLoader ?? <FullPageLoadingFallback />)
            : null
    }
    return appContent
}
function AppPageTitle({ title }: { title: string }) {
    // Effect: keeps the browser tab title in step with the app route.
    useEffect(() => {
        document.title = title
    }, [title])
    return null
}

interface AppSurfaceRouteBaseProps {
    title: string
    loadingFallback?: ReactNode
    renderBeforeLoad?: boolean
    setupOptions?: WebAppWrapperProps<unknown>['setupOptions']
}
/**
 * A route that renders code from another chunk on its first frame declares
 * the module in `routeModule`. Setup loads it next to the platform and
 * `render` gets it loaded, so the route does not suspend before that frame.
 */
type AppSurfaceRouteProps<RouteModule> = AppSurfaceRouteBaseProps &
    (
        | {
              routeModule?: undefined
              initialBoot?: undefined
              render: (routeContext: WebAppRouteOutletContext) => ReactNode
          }
        | {
              routeModule: WebAppRouteModuleLoader<RouteModule>
              initialBoot?: WebsiteContextLogicInputs<RouteModule>['initialBoot']
              render: (
                  routeContext: WebAppRouteOutletContext,
                  routeModule: RouteModule,
              ) => ReactNode
          }
    )
/**
 * Starts the keyboard shortcuts. Placed after the route's content inside its
 * Suspense boundary, it mounts only together with that content.
 */
const WebAppRouteKeyboardShortcuts: FC<{
    context: OptionsContextType
}> = ({ context }) => {
    useLogic({
        LogicClass: WebAppRouteKeyboardShortcutsLogic,
        deps: {
            keyboardShortcuts: context.services.keyboardShortcuts,
            bgModules: context.bgModules,
            events: context.events,
        },
    })
    return null
}
function AppSurfaceRoute<RouteModule>({
    routeModule,
    initialBoot,
    render,
    loadingFallback,
    renderBeforeLoad,
    title,
    setupOptions,
}: AppSurfaceRouteProps<RouteModule>) {
    const renderRouteContent = (
        routeContext: WebAppRouteOutletContext,
        content: ReactNode,
    ) => (
        <Suspense fallback={loadingFallback ?? null}>
            {content}
            <WebAppRouteKeyboardShortcuts context={routeContext.context} />
        </Suspense>
    )
    // Both branches render the same wrapper, so a route that switches between
    // them keeps its platform context.
    return (
        <>
            <AppPageTitle title={title} />
            {routeModule == null ? (
                <WebAppWrapper
                    routeModule={loadNoRouteModule}
                    loadingFallback={loadingFallback}
                    renderBeforeLoad={renderBeforeLoad}
                    setupOptions={setupOptions}
                >
                    {(routeContext) =>
                        renderRouteContent(routeContext, render(routeContext))
                    }
                </WebAppWrapper>
            ) : (
                <WebAppWrapper
                    routeModule={routeModule}
                    initialBoot={initialBoot}
                    loadingFallback={loadingFallback}
                    renderBeforeLoad={renderBeforeLoad}
                    setupOptions={setupOptions}
                >
                    {(routeContext, loadedRouteModule) =>
                        renderRouteContent(
                            routeContext,
                            render(routeContext, loadedRouteModule),
                        )
                    }
                </WebAppWrapper>
            )}
        </>
    )
}
/**
 * A signed-out visit goes to the auth page before the platform starts. A
 * visit with a stored session renders the dashboard during the global load.
 * No full-page loader shows before the dashboard.
 */
const DashboardRoute: FC<{ dashboardBoot?: DashboardBoot }> = ({
    dashboardBoot,
}) => {
    const location = useLocation()
    const routeBoot = getDashboardRouteBoot(location)
    if (routeBoot.authPath != null) {
        return (
            <Navigate
                to={routeBoot.authPath}
                replace={true}
                state={{ from: location }}
            />
        )
    }
    const boot =
        dashboardBoot &&
        routeBoot.renderBeforeLoad &&
        dashboardBoot.href === window.location.href
            ? dashboardBoot
            : undefined
    return (
        <AppSurfaceRoute
            title={'Memex'}
            loadingFallback={null}
            renderBeforeLoad={routeBoot.renderBeforeLoad}
            initialBoot={boot}
            setupOptions={DASHBOARD_SETUP_OPTIONS}
            routeModule={loadDashboardModule}
            render={({ context }, { Dashboard }) => (
                <DashboardPage context={context} Dashboard={Dashboard} />
            )}
        />
    )
}
function buildSharedTokenInviteRedirectPath(search: string, token: string) {
    const params = new URLSearchParams(search)
    params.delete('shared')
    params.set('key', token)
    return `/invite?${params.toString()}`
}
function getSharedLinkTargetFromLocation(
    location: ReturnType<typeof useLocation>,
): SharedLinkUrlTarget | null {
    return parseSharedLinkUrl(
        `${location.pathname}${location.search}${location.hash}`,
    )
}
const ReadRouteContent: FC<{
    context: OptionsContextType
    target: Extract<
        SharedLinkUrlTarget,
        {
            kind: 'content' | 'externalUrl'
        }
    >
    onLastBack?: () => void
}> = ({ context, target, onLastBack }) => {
    const navigate = useNavigate()
    const location = useLocation()
    const targetKind = target.kind
    const readRouteInputs: ConstructorParameters<
        typeof ReadRouteLogic
    >[0]['initialInputs'] = {
        targetKind,
        targetContentId:
            target.kind === 'content' ? target.contentId : undefined,
        targetUrl: target.kind === 'externalUrl' ? target.url : undefined,
        targetMode: target.mode,
        targetInviteToken: target.inviteToken,
        targetSharedResourceId:
            target.kind === 'content' ? target.sharedResourceId : undefined,
        pageInteractions: context.bgModules.pageInteractions,
        search: context.bgModules.search,
        locationSearch: location.search,
        navigate,
    }
    const { logic: readRouteLogic, state: readRouteState } = useLogic({
        LogicClass: ReadRouteLogic,
        deps: { loadImportUrlToLibrary },
        inputs: readRouteInputs,
    })
    const { resolution } = readRouteState
    if (!resolution) {
        return (
            <Suspense fallback={null}>
                <ContentViewerLoadingShell />
            </Suspense>
        )
    }
    if (resolution.kind === 'ask') {
        return (
            <Navigate
                to={buildSharedAskPath({
                    threadContentEntityId: resolution.threadContentEntityId,
                })}
                replace={true}
            />
        )
    }
    return (
        <ContentViewerPage
            context={context}
            onLastBack={onLastBack}
            routeContentId={resolution.contentId}
            routeUrl={resolution.url}
            routeSelectorId={resolution.selectorId}
            routeMode={resolution.mode}
            publicNoteId={resolution.publicNoteId}
            sharedPublicToken={resolution.inviteToken}
            sharedResourceId={resolution.sharedResourceId}
            isRouteUrlImportManaged={targetKind === 'externalUrl'}
            sharedToolMode={
                getViewerToolModeForSharedLinkMode(resolution.mode) ?? undefined
            }
            onSavedContentEntityId={readRouteLogic.handleSavedContentEntityId}
        />
    )
}
function getParentWindowOrigin(): string {
    if (typeof document === 'undefined' || !document.referrer) {
        return window.location.origin
    }
    try {
        return new URL(document.referrer).origin
    } catch {
        return window.location.origin
    }
}
const ReadRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    if (target?.kind !== 'content' && target?.kind !== 'externalUrl') {
        return <Navigate to={'/dashboard'} replace={true} />
    }
    const demoMode = getDemoModeFromSearch(location.search, 'pdf')
    const demoToast = getLandingDemoToastFromSearch(location.search)
    const isSharedReader = (target.inviteToken?.trim().length ?? 0) > 0
    const lastBackAction = new URLSearchParams(location.search).get(
        'lastBackAction',
    )
    const onLastBack =
        lastBackAction === LANDING_DEMO_CLOSE_OVERLAY_LAST_BACK_ACTION
            ? () => {
                  window.parent.postMessage(
                      { type: LANDING_DEMO_CLOSE_OVERLAY_MESSAGE_TYPE },
                      getParentWindowOrigin(),
                  )
              }
            : undefined
    return (
        <AppSurfaceRoute
            title={'Memex Reader'}
            loadingFallback={
                <Suspense fallback={null}>
                    <ContentViewerLoadingShell />
                </Suspense>
            }
            setupOptions={
                isSharedReader
                    ? {
                          demoMode,
                          deferAuthBootstrap: true,
                          skipAuthBootGate: true,
                      }
                    : { demoMode }
            }
            render={({ context }) => (
                <LandingDemoToastProvider value={demoToast}>
                    <ReadRouteContent
                        context={context}
                        target={target}
                        onLastBack={onLastBack}
                    />
                    <LandingDemoToast />
                </LandingDemoToastProvider>
            )}
        />
    )
}
const NoteCardRouteContent: FC<{
    context: OptionsContextType
    noteId: string
    publicToken?: string
}> = ({ context, noteId, publicToken }) => {
    const pageInteractions = context.bgModules.pageInteractions
    const globalLogic = context.globalLogic
    const { state: noteCardRouteState } = useLogic({
        LogicClass: NoteCardRouteLogic,
        deps: {
            noteId,
            publicToken,
            pageInteractions,
            errorHandling: context.bgModules.errorHandling,
        },
        inputs: {
            cacheEntities: (entities) =>
                globalLogic.addContentEntitiesToCache(entities),
        },
    })
    const { loadState, isUnavailable } = noteCardRouteState
    if (loadState === 'pristine' || loadState === 'running') {
        return <FullPageLoadingFallback />
    }
    if (loadState === 'error') {
        return (
            <MessagePanel
                title="Could not load this note"
                subtitle="Reload the page to try again."
            />
        )
    }
    if (isUnavailable) {
        return (
            <div
                role={'status'}
                className={cn('', 'p-4 text-sm text-muted-foreground')}
            >
                This note is unavailable or private.
            </div>
        )
    }
    return (
        <NotesList
            contentEntityId={noteId}
            displayContext={'sidebar'}
            sourceContext={{
                publicNoteId: noteId,
                publicToken,
            }}
            renderMode={'single-note-card'}
        />
    )
}
const NoteRoute: FC = () => {
    const { noteId } = useParams<{
        noteId: string
    }>()
    const location = useLocation()
    const normalizedNoteId = noteId?.trim()
    if (!normalizedNoteId) {
        return <Navigate to={'/dashboard'} replace={true} />
    }
    const searchParams = new URLSearchParams(location.search)
    const key = searchParams.get('key')?.trim()
    const isEmbedded = (() => {
        if (typeof window === 'undefined') {
            return false
        }
        try {
            return window.self !== window.top
        } catch {
            return true
        }
    })()
    if (searchParams.get('view') === 'reader' || !isEmbedded) {
        return (
            <Navigate
                to={buildSharedReadPath({
                    contentId: normalizedNoteId,
                    inviteToken: key || undefined,
                })}
                replace={true}
            />
        )
    }
    return (
        <AppSurfaceRoute
            title={'Memex Note'}
            setupOptions={{
                deferAuthBootstrap: true,
                skipAuthBootGate: true,
            }}
            render={({ context }) => (
                <main
                    className={cn(
                        '',
                        'flex h-dvh min-h-0 w-full overflow-x-hidden overflow-y-auto overscroll-contain',
                    )}
                >
                    <div className={cn('', 'min-h-dvh min-w-0 w-full')}>
                        <NoteCardRouteContent
                            context={context}
                            noteId={normalizedNoteId}
                            publicToken={key || undefined}
                        />
                    </div>
                </main>
            )}
        />
    )
}
const AskRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    const request =
        target?.kind === 'thread'
            ? {
                  id: 1,
                  request: {
                      route: 'agent-chat' as const,
                      threadId: target.threadContentEntityId,
                  },
              }
            : undefined
    if (target?.kind === 'externalUrl') {
        return (
            <AppSurfaceRoute
                title={'Memex Reader'}
                render={({ context }) => (
                    <ReadRouteContent context={context} target={target} />
                )}
            />
        )
    }
    if (target == null) {
        return (
            <Navigate
                to={`/dashboard/ask${location.search}${location.hash}`}
                replace={true}
            />
        )
    }
    return (
        <AppSurfaceRoute
            title={'Memex'}
            routeModule={loadDashboardModule}
            render={({ context }, { Dashboard }) => (
                <Dashboard
                    {...context}
                    initialRoute={'agent-chat'}
                    requestedRoute={request}
                />
            )}
        />
    )
}
const ExternalUrlRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    if (target?.kind !== 'externalUrl') {
        return <Navigate to={'/dashboard'} replace={true} />
    }
    return (
        <AppSurfaceRoute
            title={'Memex Reader'}
            render={({ context }) => (
                <ReadRouteContent context={context} target={target} />
            )}
        />
    )
}
const RootExternalUrlRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    if (target?.kind !== 'externalUrl') {
        return <Navigate to={'/dashboard'} replace={true} />
    }
    return (
        <Navigate
            to={buildSharedExternalUrlPath({
                url: target.url,
                mode: 'notes',
            })}
            replace={true}
        />
    )
}
const ViewRouteContent: FC<{
    context: OptionsContextType
    Dashboard: DashboardComponent
    target: Extract<
        SharedLinkUrlTarget,
        {
            kind: 'view'
        }
    >
}> = ({ context, Dashboard, target }) => {
    const { state: viewRouteState } = useLogic({
        LogicClass: ViewRouteLogic,
        deps: {
            inviteToken: target.inviteToken,
            search: context.bgModules.search,
            errorHandling: context.bgModules.errorHandling,
        },
    })
    const { resolveInviteState } = viewRouteState
    if (resolveInviteState === 'pristine' || resolveInviteState === 'running') {
        return <FullPageLoadingFallback />
    }
    if (resolveInviteState === 'error') {
        return (
            <MessagePanel
                title="Could not open this shared view"
                subtitle={viewRouteState.resolveInviteError}
            />
        )
    }
    return (
        <Dashboard
            {...context}
            initialRoute={'search'}
            initialSelectedDashboardViewId={target.viewId}
        />
    )
}
const SearchRouteContent: FC<{
    context: OptionsContextType
    Dashboard: DashboardComponent
    inviteToken?: string
}> = ({ context, Dashboard, inviteToken }) => {
    const { state: searchRouteState } = useLogic({
        LogicClass: SearchRouteLogic,
        deps: {
            inviteToken,
            search: context.bgModules.search,
            errorHandling: context.bgModules.errorHandling,
        },
    })
    const { sharedResourceId, resolveState } = searchRouteState
    const isResolving =
        resolveState === 'pristine' || resolveState === 'running'
    if (isResolving) {
        return <FullPageLoadingFallback />
    }
    if (resolveState === 'error') {
        return (
            <MessagePanel
                title="Could not open this shared search"
                subtitle={searchRouteState.resolveError}
            />
        )
    }
    if (sharedResourceId) {
        return (
            <SharedResourcePage
                Dashboard={Dashboard}
                sharedResourceId={sharedResourceId}
            />
        )
    }
    return <Dashboard {...context} initialRoute={'search'} />
}
const SearchRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    if (target?.kind !== 'search' || target.inviteToken == null) {
        return (
            <Navigate
                to={`/dashboard/search${location.search}${location.hash}`}
                replace={true}
            />
        )
    }
    return (
        <AppSurfaceRoute
            title={'Memex'}
            routeModule={loadDashboardModule}
            render={({ context }, { Dashboard }) => (
                <SearchRouteContent
                    context={context}
                    Dashboard={Dashboard}
                    inviteToken={
                        target?.kind === 'search'
                            ? target.inviteToken
                            : undefined
                    }
                />
            )}
        />
    )
}
const ViewRoute: FC = () => {
    const location = useLocation()
    const target = (() => getSharedLinkTargetFromLocation(location))()
    if (target?.kind !== 'view') {
        return <Navigate to={'/dashboard'} replace={true} />
    }
    return (
        <AppSurfaceRoute
            title={'Memex'}
            routeModule={loadDashboardModule}
            render={({ context }, { Dashboard }) => (
                <ViewRouteContent
                    context={context}
                    Dashboard={Dashboard}
                    target={target}
                />
            )}
        />
    )
}
const SharedDashboardResourceRoute: FC<{
    Dashboard: DashboardComponent
    sharedResourceId: string
}> = ({ Dashboard, sharedResourceId }) => {
    const location = useLocation()
    const { bgModules } = useUIContext()
    const sharedDashboardResourceRouteInputs: ConstructorParameters<
        typeof SharedDashboardResourceRouteLogic
    >[0]['initialInputs'] = {
        sharedResourceId,
        locationSearch: location.search,
        search: bgModules.search,
    }
    const { state: sharedDashboardResourceRouteState } = useLogic({
        LogicClass: SharedDashboardResourceRouteLogic,
        deps: {},
        inputs: sharedDashboardResourceRouteInputs,
    })
    const { redirectPath, shouldRenderSharedPage } =
        sharedDashboardResourceRouteState
    if (redirectPath) {
        return <Navigate to={redirectPath} replace={true} />
    }
    if (shouldRenderSharedPage) {
        return (
            <SharedResourcePage
                Dashboard={Dashboard}
                sharedResourceId={sharedResourceId}
            />
        )
    }
    return <FullPageLoadingFallback />
}
const CardPreview = lazy(
    () => import('./website/features/landing-page/ui/library-examples'),
)
const DashboardPage: FC<{
    context: OptionsContextType
    Dashboard: DashboardComponent
}> = ({ context, Dashboard }) => {
    const location = useLocation()
    const isMobilePreview = isForcedMobileDashboard(
        location.search,
        location.pathname,
    )
    const {
        sharedToken,
        sharedInviteId,
        sharedResourceId,
        selectedDashboardViewId,
        shouldShowMobileViewerOverlay,
        opensAdminSettings,
        cardPreview,
    } = getDashboardQuery(location.search)
    const normalizedDashboardPathname = location.pathname.replace(/\/+$/, '')
    const dashboardHistoryRouteState =
        typeof window === 'undefined'
            ? getDashboardHistoryRouteState(location.state)
            : getDashboardHistoryRouteState(window.history.state)
    const rootDashboardLocationKey =
        normalizedDashboardPathname === '/dashboard' &&
        dashboardHistoryRouteState?.kind === 'single' &&
        dashboardHistoryRouteState.route === 'search'
            ? `${location.key}:${location.pathname}${location.search}${location.hash}`
            : undefined
    const websiteInputs4: ConstructorParameters<
        typeof DashboardPageLogic
    >[0]['initialInputs'] = {
        eventName: OPTIMISTIC_SHARED_NAV_EVENT_NAME,
        sharedToken,
        sharedInviteId,
        sharedResourceId,
        rootDashboardLocationKey,
    }
    const { state: dashboardPageState } = useLogic({
        LogicClass: DashboardPageLogic,
        deps: {},
        inputs: websiteInputs4,
    })
    const { optimisticSharedToken } = dashboardPageState
    const isObsidianHostedSurface = isObsidianHostedDashboard(location.search)
    const globalState = useLogicState(context.globalLogic)
    const hasAuthSession = globalState.hasAuthSession
    const initialDashboardRoute = getInitialDashboardRouteFromPathname(
        location.pathname,
    )
    const routeRequest = dashboardPageState.rootDashboardRouteRequest
    const rootDashboardRouteRequest =
        routeRequest && routeRequest.locationKey === rootDashboardLocationKey
            ? routeRequest.requestedRoute
            : undefined
    const sharedInviteToken = sharedToken ?? optimisticSharedToken
    if (sharedInviteToken) {
        return (
            <Navigate
                to={buildSharedTokenInviteRedirectPath(
                    location.search,
                    sharedInviteToken,
                )}
                replace={true}
            />
        )
    }
    if (sharedInviteId) {
        return <SharedResourceInvitePage inviteId={sharedInviteId} />
    }
    if (sharedResourceId) {
        return (
            <SharedDashboardResourceRoute
                Dashboard={Dashboard}
                sharedResourceId={sharedResourceId}
            />
        )
    }
    if (cardPreview)
        return (
            <Suspense fallback={null}>
                <CardPreview layout={cardPreview} />
            </Suspense>
        )
    const dashboard = (
        <>
            <Dashboard
                {...context}
                forceMobile={isMobilePreview}
                initialRoute={initialDashboardRoute}
                initialSelectedDashboardViewId={selectedDashboardViewId}
                requestedRoute={
                    opensAdminSettings
                        ? {
                              id: -1,
                              request: {
                                  route: 'settings',
                                  settingsSearchQuery: 'Admin',
                              },
                          }
                        : rootDashboardRouteRequest
                }
            />
            {shouldShowMobileViewerOverlay ? (
                <div className={cn('', 'fixed inset-0 z-1000 overflow-hidden')}>
                    <Suspense fallback={<FullPageLoadingFallback />}>
                        <ContentViewerPage context={context} />
                    </Suspense>
                </div>
            ) : null}
        </>
    )
    if (isObsidianHostedSurface) {
        return (
            <ObsidianHostedDashboardSurface>
                {hasAuthSession === true ? (
                    dashboard
                ) : (
                    <ObsidianBrowserAuthLaunchPage />
                )}
            </ObsidianHostedDashboardSurface>
        )
    }
    return dashboard
}
const AuthRoutePage: FC = () => {
    const location = useLocation()
    const authPath = location.pathname === '/login' ? '/login' : '/auth'
    return (
        <AppSurfaceRoute
            title={authPath === '/login' ? 'Memex - Login' : 'Memex - Auth'}
            render={({ context }) => <AuthPageWrapper context={context} />}
        />
    )
}
const LegacyLandingDemoRedirect: FC<{ surface: 'web' | 'youtube' }> = ({
    surface,
}) => {
    const location = useLocation()
    const config = getLandingDemoContentConfigForOrigin(window.location.origin)
    const contentId =
        surface === 'youtube' ? config.youtubeContentId : config.webContentId
    const previousParams = new URLSearchParams(location.search)
    const params = new URLSearchParams({
        [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]:
            ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    })
    for (const key of [
        'sidebarMode',
        'chatThreadId',
        'openSidebar',
        'sidebarLayout',
        'uiTheme',
        LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
        LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
    ]) {
        const value = previousParams.get(key)
        if (value != null) {
            params.set(key, value)
        }
    }
    if (surface === 'youtube' && params.get('sidebarLayout') === 'mobile') {
        params.set('mobilePreview', '1')
    }
    return (
        <Navigate
            to={{
                pathname: `/read/${encodeURIComponent(contentId)}`,
                search: `?${params.toString()}`,
                hash: location.hash,
            }}
            replace
        />
    )
}
export const AppRoutes: FC<{ dashboardBoot?: DashboardBoot }> = ({
    dashboardBoot,
}) => (
    <>
        <ScrollToTop />
        <Routes>
            <Route
                path="/theme"
                element={<Navigate to="/components" replace />}
            />
            <Route
                path={'/embed/obsidian-sidebar'}
                element={
                    <Navigate
                        to={`/dashboard?${new URLSearchParams({
                            [OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM]:
                                OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
                        }).toString()}`}
                        replace={true}
                    />
                }
            />
            <Route
                path={`${DASHBOARD_PATH}/*`}
                element={<DashboardRoute dashboardBoot={dashboardBoot} />}
            />
            <Route path={'/search'} element={<SearchRoute />} />
            <Route path={'/ask/*'} element={<AskRoute />} />
            <Route path={'/summarize/*'} element={<ExternalUrlRoute />} />
            <Route path={'/transcribe/*'} element={<ExternalUrlRoute />} />
            <Route path={'/note/:noteId'} element={<NoteRoute />} />
            <Route path={'/read/*'} element={<ReadRoute />} />
            <Route path={'/views/*'} element={<ViewRoute />} />
            <Route path={'/http://*'} element={<RootExternalUrlRoute />} />
            <Route path={'/https://*'} element={<RootExternalUrlRoute />} />
            <Route
                path={'/invite'}
                element={
                    <AppSurfaceRoute
                        title={'Memex Invite'}
                        render={() => (
                            <SharedInviteRoute
                                buildAuthRedirectPath={buildAuthRedirectPath}
                            />
                        )}
                    />
                }
            />
            <Route
                path={'/mobile-content-script-bridge'}
                element={
                    <AppSurfaceRoute
                        title={'Memex Mobile Bridge'}
                        render={({ context }) => (
                            <MobileContentScriptBridgePage context={context} />
                        )}
                        setupOptions={{
                            disableExtensionAuthSync: true,
                            disableAuthBootstrap: true,
                            skipAuthBootGate: true,
                        }}
                    />
                }
            />
            <Route
                path={'/landing-sidebar-demo'}
                element={<LegacyLandingDemoRedirect surface="web" />}
            />
            <Route
                path={'/landing-youtube-demo'}
                element={<LegacyLandingDemoRedirect surface="youtube" />}
            />
            <Route
                path={CHECKOUT_PATH}
                element={
                    <AppSurfaceRoute
                        title={'Memex Checkout'}
                        render={({ context }) => (
                            <CheckoutRoute
                                context={context}
                                loadingFallback={<FullPageLoadingFallback />}
                            />
                        )}
                    />
                }
            />
            <Route
                path="/upgradeSuccessful"
                element={
                    <Suspense fallback={null}>
                        <UpgradeSuccessPage />
                    </Suspense>
                }
            />
            <Route path={AUTH_PATH} element={<AuthRoutePage />} />
            <Route
                path={'/auth/extension-pairing'}
                element={
                    <AppSurfaceRoute
                        title={'Connect browser extension'}
                        render={({ context }) => (
                            <ExtensionPairingPage
                                auth={context.bgModules.auth}
                            />
                        )}
                    />
                }
            />
            <Route
                path={'/admin/*'}
                element={<Navigate to={MEMEX_ADMIN_SETTINGS_PATH} replace />}
            />
            <Route
                path={'/migrate'}
                element={
                    <AppSurfaceRoute
                        title={'Migrate to Memex'}
                        setupOptions={{ skipAuthBootGate: true }}
                        render={({ context }) => (
                            <MigrationPage context={context} />
                        )}
                    />
                }
            />
            <Route
                path={'/get-started'}
                element={
                    <AppSurfaceRoute
                        title={'Memex Onboarding'}
                        render={() => <GetStartedPage />}
                    />
                }
            />
            <Route
                path={'/onboarding'}
                element={<RedirectWithSearch to="/get-started" />}
            />
            <Route
                path={'/integrations'}
                element={
                    <AppSurfaceRoute
                        title={'Memex Integrations'}
                        render={() => <IntegrationsPage />}
                    />
                }
            />
            <Route path={'/login'} element={<AuthRoutePage />} />
            <Route
                path={'/components'}
                element={
                    <>
                        <AppPageTitle title="Memex Component Library" />
                        <main className="ui-page-content">
                            <Suspense fallback={null}>
                                <ComponentLibraryPage />
                            </Suspense>
                        </main>
                    </>
                }
            />
            <Route
                path={'*'}
                element={<Navigate to={DASHBOARD_PATH} replace />}
            />
        </Routes>
    </>
)
const RedirectWithSearch: FC<{ to: string }> = ({ to }) => {
    const location = useLocation()
    return <Navigate to={{ pathname: to, search: location.search }} replace />
}
export const WebsiteRouteTree = AppRoutes
export const WebsiteProviders: FC<{
    app?: App
    children: ReactNode
}> = ({ children, app = getPublicWebApp() }) => {
    const fallbackTheme = (() => getInitialWebsiteTheme())()
    return (
        <FrontendAppProvider app={app}>
            <ThemeProvider
                defaultTheme={fallbackTheme}
                icons={ICON_EXT_PATH_REGISTRY}
            >
                <FontLoader />
                {children}
            </ThemeProvider>
        </FrontendAppProvider>
    )
}
const WebsiteApp: FC<{ dashboardBoot?: DashboardBoot }> = ({
    dashboardBoot,
}) => (
    <WebsiteProviders>
        <BrowserRouter>
            <WebsiteRouteTree dashboardBoot={dashboardBoot} />
        </BrowserRouter>
    </WebsiteProviders>
)
export default WebsiteApp
