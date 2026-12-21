/* oxlint-disable no-console */
import type { StatusBarStyle } from 'expo-status-bar'
import type {
    ShouldStartLoadRequest,
    WebViewErrorEvent,
    WebViewHttpErrorEvent,
    WebViewNavigation,
    WebViewNavigationEvent,
    WebViewMessageEvent,
    WebViewOpenWindowEvent,
    WebViewRenderProcessGoneEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { Logic } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { buildWebViewPreloadScript } from './webview-preload-script'
import {
    isTabletSizedViewport,
    type NativeMobileDeviceType,
} from '@app/common/features/ui-environment/viewport-size'
import type { HostEnvironment } from '@app/common/features/ui-environment/host-environment'
import {
    MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
    MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
    type MobileOAuthBridgeRequest,
    type MobileOAuthBridgeResult,
} from '@app/common/features/auth/mobile-oauth-bridge'
import { OAuthTwoFactorRequired } from '@app/common/features/auth'
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from '@app/common/features/auth/mobile-auth-state-bridge'
import {
    MOBILE_AUTH_REQUIRED_MESSAGE_TYPE,
    MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
} from '@app/common/features/auth/mobile-auth-session-bridge'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import {
    MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD,
    MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
    MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
    MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PAGE_PATH,
    MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
    MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
    type MobileSidebarCommandMessage,
    type MobileSidebarPageContext,
    type MobileSidebarPanelMessage,
} from '@app/common/features/mobile-browser/page-bridge-protocol'
import { getJwtSubject } from '~/utils/jwt'
import type { SavedPageContext } from '../background/saved-page'
import {
    MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
    type MobileUpgradeBridgeResult,
} from '@app/common/features/entitlements/mobile-upgrade-bridge'
import {
    MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
    type MobileRestorePurchaseBridgeResult,
} from '@app/common/features/entitlements/mobile-restore-purchase-bridge'
import {
    MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
    type MobileShareBridgeResult,
} from '@app/common/features/mobile-share/mobile-share-bridge'
import {
    MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
    type MobileSelectInstanceBridgeRequest,
} from '@app/common/features/self-hosting/mobile-instance-bridge'
import {
    normalizeMemexInstanceOriginInput,
    getMemexInstanceDisplayName,
} from '@app/common/features/self-hosting/endpoints'
import {
    MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
    MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
    MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
    MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
    MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
    MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
    MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
    createMobileShellColorThemeSyncMessage,
    createMobileSelectorScrollRequestMessage,
    isMobileShellColorThemeChangedEvent,
    type MobileBrowserNavigationStateMessage,
    type MobileContentScriptErrorReportMessage,
    type MobileContentScriptRpcEventMessage,
    type MobileContentScriptRpcRequestMessage,
    type MobileContentScriptRpcResponseMessage,
    type MobileImageFullscreenRequestMessage,
    type MobileDocumentBoundMessage,
    getMobilePageBridgeDocumentKey,
    MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
    type MobileSidebarChunksRequestMessage,
} from '@app/common/features/mobile-browser/mobile-browser-bridge'
import {
    buildMobileWebViewUrl,
    getSupportedMobileOAuthProviderForUrl,
    MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
    parseMobileWebViewBridgeMessage,
    type MobileWebViewBridgeMessage,
    type MobileWebViewDocumentStartedMessage,
    shouldBlockMobileWebViewExternalAppNavigation,
    shouldOpenUrlInMobileWebViewBrowser,
    type SupportedMobileOAuthProvider,
} from './mobile-webview-bridge'
import {
    extractOAuthCallbackUrl,
    isMatchingOAuthCallbackUrl,
    resolveOAuthCallbackParam,
} from '../utils/auth-callback-routing'
import {
    extractFirstHttpUrl,
    getSharedHttpUrlFromShareIntent,
    isSharedImageUrl,
} from './mobile-share-intent'
import {
    createMobileDashboardReturnState,
    isMobileDashboardUrl,
    resolveMobileViewerDestinationUrl,
    resolveMobileBackAction,
    updateMobileDashboardReturnState,
    type MobileDashboardReturnState,
} from './mobile-navigation-stack'
import {
    applySaveUrlResultToChildWebViewState,
    createInitialSharedUrlChildWebViewState,
    createSavedChildWebViewState,
    isSaveContentInsufficientCreditsErrorCode,
    keepSaveUrlRequestPending,
    resolvePendingSaveUrlForNavigation,
    shouldSkipMobileSharePageTools,
} from './mobile-save-url-state'
import {
    buildChildInjectedJavaScriptBeforeContentLoaded,
    buildFeaturebaseHelpUrl,
    buildInjectedJavaScriptBeforeContentLoaded,
    buildMobileContentScriptInjectionScript,
    buildMobileNativeBridgeDispatchScript,
    buildNativeSafeAreaInsetScript,
    buildMobileOAuthResultDispatchScript,
    buildMobileRestorePurchaseResultDispatchScript,
    buildMobileSharedPayload,
    buildMobileShellColorThemeSyncDispatchScript,
    buildMobileShareResultDispatchScript,
    buildMobileSelectInstanceResultDispatchScript,
    buildMobileUpgradeResultDispatchScript,
    buildMobileSavedUrlInjectionScript,
    buildMobileSidebarChunksFailureScript,
    buildMobileSidebarChunksInjectionScript,
    buildMobileWebViewLoadingOverlayRemovalScript,
    buildDocumentGuardedScript,
    buildOriginGuardedScript,
    buildWebOAuthCompletionUrl,
    ChildContentScriptInjectionAttempt,
    ChildWebViewState,
    createMobileSaveUrlRequestId,
    createMobileSaveUrlTopUpRequestId,
    createSaveUrlSentPillState,
    doesAuthSessionMatchApiUrl,
    FeaturebaseJwtRequestState,
    getFailedPageOpenTarget,
    getFirstParamValue,
    getMobileBrowserUserAgentForUrl,
    getMobileContentScriptSourceKey,
    isHttpUrl,
    isInternalWebViewUrl,
    hasAuthSessionFragment,
    isMobileSidebarPageUrl,
    isNativeOAuthCallbackUrl,
    isSameOriginAsDashboard,
    isTopFrameNavigation,
    isXTwitterUrl,
    isYouTubeUrl,
    MainWebViewErrorState,
    MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS,
    MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS,
    MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS,
    MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS,
    MOBILE_SAVE_URL_SENT_PILL_MS,
    MOBILE_SAVE_URL_TOP_UP_SOURCE,
    MobileBrowserWebViewSurface,
    type MobileNativeDispatchMessage,
    MobileSharedPayloadItem,
    PendingExternalOAuthState,
    SaveUrlRequestState,
    shouldInjectMobileContentScriptIntoUrl,
    shouldUseEmbeddedOAuthOverlay,
    withoutAuthSessionFragment,
} from '../utils/screen-helpers'
import { extractForwardableShareItems } from './shared-file'
import {
    resolveWelcomeScreenShareLaunch,
    getWelcomeScreenWebViewUrl,
    getWelcomeScreenInitialWebViewUrl,
    createWelcomeScreenInitialState,
} from './welcome-screen-launch'
import type {
    WelcomeScreenLogicDeps,
    WelcomeScreenLogicProps,
    StateUpdate,
    WelcomeScreenState,
    WelcomeScreenReactionSnapshot,
} from './welcome-screen-state'
import {
    CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX,
    CHILD_ERROR_REPORTS_PER_MINUTE,
    createMobileDocumentKey,
    INVALID_NATIVE_AUTH_SESSION_REASONS,
    isAllowedPageHelperMessage,
    MAIN_WEBVIEW_READY_FALLBACK_TIMEOUT_MS,
    MOBILE_SIDEBAR_QUEUE_MAX_LENGTH,
    MOBILE_SIDEBAR_QUEUE_MAX_MESSAGES,
    MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
    nativeOAuthFailure,
    POST_AUTH_SESSION_SETTLE_MS,
    shouldRefreshNativeAuthSessionBeforeSave,
} from './welcome-screen-helpers'
// A test imports this type from here.
export type { WelcomeScreenLogicDependencies } from './welcome-screen-state'

/** The page helper messages the app relays between the two views. */
type MobileSidebarRelayMessage = MobileDocumentBoundMessage<
    | MobileContentScriptRpcRequestMessage
    | MobileContentScriptRpcResponseMessage
    | MobileContentScriptRpcEventMessage
>

type PendingChildWebViewOpen = {
    url: string
    savedUrl?: string
    selectorId?: string
}

type ForwardedImageShare = {
    id: string
    apiUrl: string
    accountGeneration: number
    cancelled: boolean
}

export class WelcomeScreenLogic extends Logic<
    WelcomeScreenLogicDeps & { initialInputs: WelcomeScreenLogicProps },
    WelcomeScreenState
> {
    private readonly sidebarVisibilityRequest = new LatestRequest(this.signal)
    private readonly shareIntentRequest = new LatestRequest(this.signal)
    private get services() {
        return this.deps.services
    }
    private get background() {
        return this.currentInputs.background
    }
    private get globalLogic() {
        return this.deps.globalLogic
    }
    private get globalState() {
        return this.currentInputs.globalState
    }
    private get shareIntent() {
        return this.currentInputs.shareIntent
    }
    private get resetShareIntent() {
        return this.currentInputs.resetShareIntent
    }
    private get isReady() {
        return this.currentInputs.isReady
    }
    private get hasShareIntent() {
        return this.currentInputs.hasShareIntent
    }
    private get searchParams() {
        return this.currentInputs.searchParams
    }
    private get currentAppUrl() {
        return this.currentInputs.currentAppUrl
    }
    private get webViewRef() {
        return this.currentInputs.webViewRef
    }
    private get childWebViewRef() {
        return this.currentInputs.childWebViewRef
    }
    private get authWebViewRef() {
        return this.currentInputs.authWebViewRef
    }
    private get sidebarWebViewRef() {
        return this.currentInputs.sidebarWebViewRef
    }
    /** The website view's main-frame URL and title, from native events only. */
    private childMainFrameUrl: string | null = null
    private childMainFrameTitle: string | null = null
    /** Changes with every main-frame document of the website view. */
    private childDocumentKey: string = createMobileDocumentKey()
    private childErrorReportTimes: number[] = []
    /** Open chunk requests of the website view's current document. */
    private childChunkRequests = { documentKey: '', inFlight: 0 }
    /** The main web view's top-level URL, from native events only. */
    private mainWebViewNativeUrl: string | null = null
    /** The sidebar view's top-level URL, from native events only. */
    private sidebarViewNavigationUrl: string | null = null
    private isSidebarViewReady = false
    private sidebarViewHasOpenOverlay = false
    private pendingSidebarMessages: (
        | MobileSidebarRelayMessage
        | MobileSidebarCommandMessage
    )[] = []
    private pendingSidebarMessagesLength = 0
    private lastSentSidebarPageContext: string | null = null
    /** The document whose page helper posted its bridge ready. */
    private childPageHelperReadyDocumentKey: string | null = null
    private lastChildContentScriptInjection: string | null = null
    // The last document the runtime went into, with its source and version.
    // A load start keeps it: document ids are unique, and a document that
    // already got the runtime must not get it again.
    private injectedChildDocumentKey: string | null = null
    private failedChildContentScriptInjection: string | null = null
    private childContentScriptInjectionAttempt: ChildContentScriptInjectionAttempt | null =
        null
    private lastChildContentScriptRetryAt: number = 0
    private lastChildRuntimeInjectionGateLogKey: string | null = null
    private lastChildContentScriptUnavailableReport: string | null = null
    private latestMainNavigationState: MobileBrowserNavigationStateMessage | null =
        null
    private dashboardCanConsumeBack = false
    /** Whether the page in each webview has an overlay that back should close. */
    private mainWebViewHasOpenOverlay = false
    private childWebViewHasOpenOverlay = false
    private dashboardReturnState: MobileDashboardReturnState | null = null
    private saveUrlRequests: Record<string, SaveUrlRequestState> = {}
    private saveUrlRequestTimeouts: Record<
        string,
        ReturnType<typeof setTimeout>
    > = {}
    private saveUrlSentPillTimeout: ReturnType<typeof setTimeout> | null = null
    private nativeShareSaveReturnTimeout: ReturnType<typeof setTimeout> | null =
        null
    private nativeShareSaveStartedAt: number = 0
    private featurebaseJwtRequests: Record<string, FeaturebaseJwtRequestState> =
        {}
    private lastBridgeEventTarget: MobileBrowserWebViewSurface = 'child'
    private nativeSignInInFlight: boolean = false
    private isInstanceSelectionInFlight = false
    /** The auth web view's top-level page, as its navigation reports it. */
    private authWebViewNavigationUrl: string | null = null
    private pendingExternalOAuth: PendingExternalOAuthState | null = null
    private pendingAuthRequired: {
        reason?: string
        openerSurface: MobileBrowserWebViewSurface
    } | null = null
    private pendingChildWebViewOpen: PendingChildWebViewOpen | null = null
    private lastHandledShareSignature: string | null = null
    private inFlightFileShare: {
        signature: string
        signal: AbortSignal
    } | null = null
    private hasStartedContentScriptCache = false
    private hasResolvedInitialShareIntent = false
    private nativeShareSaveCompletedForCurrentChild: boolean = false
    private lastHandledRouteParamUrl: string | null = null
    private lastHandledOAuthCallbackUrl: string | null = null
    private pendingOAuthFallbackCallback: Promise<string | null> | null = null
    private pendingNativeOAuthResume: string | null = null
    private resumedNativeOAuthUrl: string | null = null
    private lastInjectedShareNonce: string | null = null
    private shareAccountGeneration = 0
    private shareAccountId: string | null = null
    private forwardedImageShare: ForwardedImageShare | null = null
    private readonly cancelledImageShareIds = new Set<string>()
    private lastAuthSessionAcceptedAt: number = 0
    private lastCompletedAuthWebViewSessionKey: string | null = null
    private isMainWebViewBridgeReady: boolean = false
    private pendingDashboardRefreshAfterLinkSave = false
    private mainWebViewReadyFallbackTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private didNotifyInitialPresentationReady = false
    constructor(
        deps: WelcomeScreenLogicDeps & {
            initialInputs: WelcomeScreenLogicProps
        },
    ) {
        super({
            deps,
            initialState: createWelcomeScreenInitialState(deps),
        })
    }
    private reactionSnapshot: WelcomeScreenReactionSnapshot | null = null
    private isStateReactionScheduled = false
    private childWebViewMountFrame: number | null = null

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(this.connectSaveQueue())
        this.logInitialLaunchDiagnostic()
        this.registerCleanup(this.subscribeIncomingOAuthCallbacks())
        this.registerCleanup(this.subscribeMobileBackHandler())
        this.registerCleanup(this.loadMobileActionSidebarVisibility())
        this.registerCleanup(this.cancelChildWebViewMountFrame)
        this.registerCleanup(this.subscribe(this.scheduleStateReactions))
        this.shareAccountId = this.getImageShareAccountId()
        this.registerCleanup(
            this.globalLogic.plugins.auth.subscribe(() => {
                const accountId = this.getImageShareAccountId()
                if (accountId !== this.shareAccountId) {
                    this.shareAccountId = accountId
                    this.shareAccountGeneration++
                }
                this.scheduleStateReactions()
            }),
        )

        const snapshot = this.readReactionSnapshot()
        this.reactionSnapshot = snapshot
        this.runStateReactions(null, snapshot)
        void this.resumePendingOAuthFallback(this.signal)
    }

    protected async onCleanup(): Promise<void> {
        this.cleanupTransientRequests()
    }

    private readReactionSnapshot = (): WelcomeScreenReactionSnapshot => {
        const authState = this.globalLogic.plugins.auth.state
        return {
            state: this.state,
            currentAuthSession: authState.currentAuthSession,
            hasAuthSession: authState.hasAuthSession,
            inputs: this.currentInputs,
        }
    }

    /**
     * Runs once after a burst of changes to this Logic's state, the auth
     * session or the inputs, so the reactions see the settled values.
     */
    private scheduleStateReactions = () => {
        if (this.reactionSnapshot == null || this.isStateReactionScheduled) {
            return
        }
        this.isStateReactionScheduled = true
        queueMicrotask(() => {
            this.isStateReactionScheduled = false
            if (this.signal.aborted) {
                return
            }
            const previous = this.reactionSnapshot
            const next = this.readReactionSnapshot()
            this.reactionSnapshot = next
            this.runStateReactions(previous, next)
        })
    }

    /**
     * Each reaction runs when one of the values it depends on changed since the
     * last run, and all of them on the first run. The order carries behaviour.
     */
    private runStateReactions(
        previous: WelcomeScreenReactionSnapshot | null,
        next: WelcomeScreenReactionSnapshot,
    ): void {
        const changed = (
            read: (snapshot: WelcomeScreenReactionSnapshot) => unknown[],
        ): boolean => {
            if (!previous) {
                return true
            }
            const before = read(previous)
            return read(next).some(
                (value, index) => !Object.is(value, before[index]),
            )
        }

        if (changed((s) => [s.state.currentWebViewUrl])) {
            this.handleCurrentWebViewUrlChange()
        }
        if (
            changed((s) => [
                s.currentAuthSession,
                s.hasAuthSession,
                s.state.pendingSharedSaveUrl,
            ])
        ) {
            this.startPendingSharedSaveRequest()
            this.syncSaveQueueSession()
        }
        if (
            changed((s) => [
                s.inputs.currentAppUrl,
                s.inputs.searchParams.oauthCallbackUrl,
            ])
        ) {
            this.syncInitialOAuthCallbackUrl()
        }
        if (
            changed((s) => [
                s.inputs.hasShareIntent,
                s.inputs.searchParams.dataUrl,
                s.inputs.shareIntent,
                s.inputs.windowDimensions.height,
                s.inputs.windowDimensions.width,
            ])
        ) {
            this.ensureInitialShareDashboardReturnState()
        }
        if (
            changed((s) => [
                s.state.forwardedShareItems,
                s.state.forwardedShareNonce,
                s.state.isWebViewLoaded,
                s.currentAuthSession,
                s.inputs.currentAppUrl,
            ])
        ) {
            this.injectForwardedSharePayload()
        }
        if (
            changed((s) => [
                s.inputs.currentAppUrl,
                s.inputs.searchParams.oauthCallbackUrl,
                s.state.currentWebViewUrl,
                s.state.isWebViewLoaded,
            ])
        ) {
            this.handleInitialOAuthCallbackParam()
        }
        if (
            changed((s) => [
                s.currentAuthSession,
                s.state.childDocumentReadyState?.documentId,
                s.state.childDocumentReadyState?.url,
                s.state.childWebViewState?.openedUrl,
                s.state.childWebViewState?.isLoading,
                s.state.childWebViewState?.isRuntimeReady,
                s.state.childWebViewState?.navigationState?.url,
                s.state.childWebViewState?.url,
                s.state.mobileContentScriptManifestRuntimeVersion,
                s.state.mobileContentScriptSource,
            ])
        ) {
            this.injectChildContentScriptWhenReady()
        }
        if (
            changed((s) => [
                s.state.childWebViewState?.isLoading,
                s.state.childWebViewState?.isRuntimeReady,
            ])
        ) {
            this.revealChildPageAfterFirstLoad()
        }
        if (
            changed((s) => [
                s.state.childWebViewState,
                s.state.shouldMountChildWebView,
            ])
        ) {
            this.mountChildWebViewAfterLoadingFrame()
        }
        if (changed((s) => [s.state.childWebViewState == null])) {
            this.releaseMobileContentScriptSource()
            this.releaseSidebarViewWithoutChild()
        }
        if (changed((s) => [s.state.childWebViewState])) {
            this.syncSidebarPageContext()
        }
        if (
            changed((s) => [
                s.state.childWebViewState?.openedUrl,
                s.state.childWebViewState?.navigationState?.url,
                s.state.childWebViewState?.url,
                s.state.mobileContentScriptSource,
                s.state.nativeShareSavePageLoadingState,
            ])
        ) {
            this.refreshChildContentScriptSourceIfMissing()
        }
        if (changed((s) => [s.currentAuthSession, s.hasAuthSession])) {
            this.handlePendingAuthRequired()
        }
        if (
            changed((s) => [
                s.currentAuthSession,
                s.hasAuthSession,
                s.state.authWebViewState,
                s.state.currentWebViewUrl,
            ])
        ) {
            this.handleInitialNativeAuthRouting()
        }
        if (changed((s) => [s.currentAuthSession])) {
            this.handleNativeAuthSessionBackendMismatch()
        }
        if (
            changed((s) => [
                s.currentAuthSession,
                s.hasAuthSession,
                s.state.childWebViewState,
            ])
        ) {
            this.handleMissingChildAuthSession()
        }
        if (
            changed((s) => [
                s.inputs.globalState.colorTheme,
                s.inputs.globalState.colorThemePreference,
            ])
        ) {
            this.syncShellThemeToWebViews()
        }
        if (
            !this.didNotifyInitialPresentationReady &&
            (!next.state.isMainWebViewLoading ||
                next.state.sharedSavePage != null ||
                next.state.mainWebViewError != null ||
                next.state.authWebViewState != null ||
                next.state.childWebViewState != null)
        ) {
            this.didNotifyInitialPresentationReady = true
            next.inputs.onInitialPresentationReady?.()
        }
    }

    private logInitialLaunchDiagnostic = () => {
        if (
            !this.services.nativeRuntime.isDevelopment ||
            this.rawOAuthCallbackUrl
        ) {
            return
        }

        console.warn('[mobile-launch-diagnostic]', {
            currentAppUrl: this.currentAppUrl,
            routeDataUrl: this.initialRouteParamUrl,
            hasShareIntent: this.hasShareIntent,
            initialSharedUrl: this.initialSharedUrl,
            initialWebViewUrl: this.initialWebViewUrl,
            initialChildWebViewUrl: this.initialNativeShareSaveUrl,
        })
    }
    private resolveStateUpdate = <T>(current: T, value: StateUpdate<T>): T => {
        return typeof value === 'function'
            ? (value as (current: T) => T)(current)
            : value
    }
    private setResolvedStateValue = <Key extends keyof WelcomeScreenState>(
        key: Key,
        value: StateUpdate<WelcomeScreenState[Key]>,
    ) => {
        const nextValue = this.resolveStateUpdate(this.state[key], value)
        if (Object.is(this.state[key], nextValue)) {
            return
        }
        this.setState({
            [key]: nextValue,
        } as Partial<WelcomeScreenState>)
    }
    private setOAuthOverlayState = (
        value: StateUpdate<WelcomeScreenState['oauthOverlayState']>,
    ) => {
        this.setState({
            oauthOverlayState: this.resolveStateUpdate(
                this.state.oauthOverlayState,
                value,
            ),
        })
    }
    private setAuthWebViewState = (
        value: StateUpdate<WelcomeScreenState['authWebViewState']>,
    ) => {
        const authWebViewState = this.resolveStateUpdate(
            this.state.authWebViewState,
            value,
        )
        // A new auth web view starts on its own page.
        if (authWebViewState !== this.state.authWebViewState) {
            this.authWebViewNavigationUrl = null
        }
        this.setState({ authWebViewState })
    }
    private setImageFullscreenState = (
        value: StateUpdate<WelcomeScreenState['imageFullscreenState']>,
    ) => {
        this.setState({
            imageFullscreenState: this.resolveStateUpdate(
                this.state.imageFullscreenState,
                value,
            ),
        })
    }
    private setCurrentWebViewUrl = (
        value: StateUpdate<WelcomeScreenState['currentWebViewUrl']>,
    ) => {
        this.setResolvedStateValue('currentWebViewUrl', value)
    }
    private setMobileContentScriptSource = (
        value: StateUpdate<WelcomeScreenState['mobileContentScriptSource']>,
    ) => {
        const source = this.resolveStateUpdate(
            this.state.mobileContentScriptSource,
            value,
        )
        if (source === this.state.mobileContentScriptSource) {
            return
        }
        // The only place that hashes the source: the key is kept next to it.
        this.setState({
            mobileContentScriptSource: source,
            mobileContentScriptSourceKey:
                getMobileContentScriptSourceKey(source),
        })
    }
    private setMobileContentScriptManifestRuntimeVersion = (
        value: StateUpdate<
            WelcomeScreenState['mobileContentScriptManifestRuntimeVersion']
        >,
    ) => {
        this.setResolvedStateValue(
            'mobileContentScriptManifestRuntimeVersion',
            value,
        )
    }
    private setMainWebViewError = (
        value: StateUpdate<WelcomeScreenState['mainWebViewError']>,
    ) => {
        this.setState({
            mainWebViewError: this.resolveStateUpdate(
                this.state.mainWebViewError,
                value,
            ),
        })
    }
    private setPendingSharedSaveUrl = (
        value: StateUpdate<WelcomeScreenState['pendingSharedSaveUrl']>,
    ) => {
        this.setState({
            pendingSharedSaveUrl: this.resolveStateUpdate(
                this.state.pendingSharedSaveUrl,
                value,
            ),
        })
    }
    private setNativeShareSavePageLoadingState = (
        value: StateUpdate<
            WelcomeScreenState['nativeShareSavePageLoadingState']
        >,
    ) => {
        this.setState({
            nativeShareSavePageLoadingState: this.resolveStateUpdate(
                this.state.nativeShareSavePageLoadingState,
                value,
            ),
        })
    }
    private setChildRuntimeErrorMessage = (
        value: StateUpdate<WelcomeScreenState['childRuntimeErrorMessage']>,
    ) => {
        this.setState({
            childRuntimeErrorMessage: this.resolveStateUpdate(
                this.state.childRuntimeErrorMessage,
                value,
            ),
        })
    }
    private setSaveUrlRequestFailureState = (
        value: StateUpdate<WelcomeScreenState['saveUrlRequestFailureState']>,
    ) => {
        this.setState({
            saveUrlRequestFailureState: this.resolveStateUpdate(
                this.state.saveUrlRequestFailureState,
                value,
            ),
        })
    }
    private setSaveUrlSentPillState = (
        value: StateUpdate<WelcomeScreenState['saveUrlSentPillState']>,
    ) => {
        this.setState({
            saveUrlSentPillState: this.resolveStateUpdate(
                this.state.saveUrlSentPillState,
                value,
            ),
        })
    }
    private setChildWebViewState = (
        value: StateUpdate<WelcomeScreenState['childWebViewState']>,
    ) => {
        this.setState({
            childWebViewState: this.resolveStateUpdate(
                this.state.childWebViewState,
                value,
            ),
        })
    }
    private setIsWebViewLoaded = (
        value: StateUpdate<WelcomeScreenState['isWebViewLoaded']>,
    ) => {
        this.setResolvedStateValue('isWebViewLoaded', value)
    }
    private setIsMainWebViewLoading = (
        value: StateUpdate<WelcomeScreenState['isMainWebViewLoading']>,
    ) => {
        this.setResolvedStateValue('isMainWebViewLoading', value)
    }
    private setHasResolvedInitialAuthState = (
        value: StateUpdate<WelcomeScreenState['hasResolvedInitialAuthState']>,
    ) => {
        this.setResolvedStateValue('hasResolvedInitialAuthState', value)
    }
    private setMobileActionSidebarVisible = (
        value: StateUpdate<WelcomeScreenState['mobileActionSidebarVisible']>,
    ) => {
        this.setResolvedStateValue('mobileActionSidebarVisible', value)
    }
    private clearMainWebViewReadyFallbackTimeout = () => {
        if (this.mainWebViewReadyFallbackTimeout) {
            clearTimeout(this.mainWebViewReadyFallbackTimeout)
            this.mainWebViewReadyFallbackTimeout = null
        }
    }
    cleanupTransientRequests = () => {
        this.clearMainWebViewReadyFallbackTimeout()
        for (const timeoutId of Object.values(this.saveUrlRequestTimeouts)) {
            clearTimeout(timeoutId)
        }
        this.saveUrlRequestTimeouts = {}
        if (this.saveUrlSentPillTimeout) {
            clearTimeout(this.saveUrlSentPillTimeout)
            this.saveUrlSentPillTimeout = null
        }
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
            this.nativeShareSaveReturnTimeout = null
        }
        for (const request of Object.values(this.featurebaseJwtRequests)) {
            clearTimeout(request.timeoutId)
            request.resolve(undefined)
        }
        this.featurebaseJwtRequests = {}
    }
    private syncInitialOAuthCallbackUrl = () => {
        this.lastHandledOAuthCallbackUrl = resolveOAuthCallbackParam({
            rawValue: this.rawOAuthCallbackUrl,
            expectedCallbackUrl: this.mobileOAuthCallbackUrl,
        })
    }
    private ensureInitialShareDashboardReturnState = () => {
        if (
            !this.initialNativeShareSaveUrl ||
            this.initialNativeShareShouldSkipPageTools ||
            this.dashboardReturnState
        ) {
            return
        }
        this.dashboardReturnState = createMobileDashboardReturnState({
            dashboardUrl: this.mobileDashboardUrl,
            openedUrl: this.initialNativeShareSaveUrl,
            returnToDashboard: true,
        })
    }
    /**
     * Starts the runtime cache for the child web view and reads the runtime
     * from disk. Only an open child web view holds the source in memory.
     */
    private startMobileContentScriptCache = (): void => {
        if (this.signal.aborted) return
        if (this.hasStartedContentScriptCache) {
            this.loadMobileContentScriptSource()
            return
        }
        this.hasStartedContentScriptCache = true
        const signal = this.signal
        let devRefreshInterval: ReturnType<typeof setInterval> | undefined
        this.loadMobileContentScriptSource()
        if (this.services.nativeRuntime.isDevelopment) {
            devRefreshInterval = setInterval(() => {
                if (signal.aborted) return
                void this.background.mobileContentScriptCache.refreshIfStale(
                    'manual',
                )
            }, MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS)
        }
        const unsubscribeContentScript =
            this.background.mobileContentScriptCache.subscribe(
                (runtimeVersion) => {
                    if (signal.aborted) return
                    // An open page keeps the runtime it holds: injecting a
                    // new version reloads it. The next open reads the new one.
                    if (
                        this.state.childWebViewState &&
                        this.state.mobileContentScriptSource
                    ) {
                        return
                    }
                    this.setMobileContentScriptManifestRuntimeVersion(
                        runtimeVersion,
                    )
                    if (this.state.childWebViewState) {
                        this.loadMobileContentScriptSource({ reload: true })
                    }
                },
            )
        this.registerCleanup(() => {
            this.hasStartedContentScriptCache = false
            if (devRefreshInterval) {
                clearInterval(devRefreshInterval)
            }
            unsubscribeContentScript()
        })
    }
    private mobileContentScriptSourceLoad: number = 0
    private isLoadingMobileContentScriptSource = false
    private loadMobileContentScriptSource = (
        options: { reload?: boolean } = {},
    ): void => {
        if (
            this.signal.aborted ||
            (!options.reload &&
                (this.state.mobileContentScriptSource ||
                    this.isLoadingMobileContentScriptSource))
        ) {
            return
        }
        const signal = this.signal
        const load = ++this.mobileContentScriptSourceLoad
        this.isLoadingMobileContentScriptSource = true
        this.setState({
            loadContentScriptState: 'running',
            loadContentScriptError: null,
        })
        void (async () => {
            await this.background.mobileContentScriptCache.initialize()
            if (signal.aborted) return
            let runtime =
                await this.background.mobileContentScriptCache.getReadyRuntime()
            if (signal.aborted || load !== this.mobileContentScriptSourceLoad) {
                return
            }
            if (!runtime) {
                // The cache reports why a refresh fails; here the person learns of it.
                await this.background.mobileContentScriptCache.refreshIfStale(
                    'manual',
                )
                if (
                    signal.aborted ||
                    load !== this.mobileContentScriptSourceLoad
                ) {
                    return
                }
                runtime =
                    await this.background.mobileContentScriptCache.getReadyRuntime()
                if (
                    signal.aborted ||
                    load !== this.mobileContentScriptSourceLoad
                ) {
                    return
                }
            }
            if (!runtime) {
                this.setState({
                    loadContentScriptState: 'error',
                    loadContentScriptError: MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
                })
                this.showChildRuntimeSourceUnavailable()
                return
            }
            this.setMobileContentScriptManifestRuntimeVersion(runtime.version)
            this.setState({ loadContentScriptState: 'success' })
            // Without a child web view the source stays on disk; opening one
            // reads it again.
            if (this.state.childWebViewState) {
                this.setMobileContentScriptSource(runtime.source)
                // A later refresh brought the runtime the reader was missing.
                if (
                    this.state.childRuntimeErrorMessage ===
                    MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE
                ) {
                    this.setChildRuntimeErrorMessage(null)
                }
            }
        })()
            .catch((error: unknown) => {
                if (
                    signal.aborted ||
                    load !== this.mobileContentScriptSourceLoad
                ) {
                    return
                }
                this.services.errorHandling.captureError(error, {
                    context: 'child-webview:sidebar-runtime-source-load',
                    errorClass: 'yellow',
                })
                this.setState({
                    loadContentScriptState: 'error',
                    loadContentScriptError:
                        error instanceof Error ? error.message : String(error),
                })
            })
            .finally(() => {
                if (load === this.mobileContentScriptSourceLoad) {
                    this.isLoadingMobileContentScriptSource = false
                }
            })
    }
    /**
     * Loads the drawer chunks that the child page's chunk registry asked for
     * and injects them. Like the drawer, the source is read from disk for each
     * request and never kept in state.
     */
    private injectSidebarChunksIntoChildWebView = (
        message: MobileSidebarChunksRequestMessage,
    ): void => {
        if (this.signal.aborted || !this.state.childWebViewState) return
        const signal = this.signal
        // The website can post chunk requests too: a document gets a few at
        // a time, and each reads every chunk once (see the cache).
        const documentKey = this.childDocumentKey
        const webView = this.childWebViewRef.current
        const isCurrentDocument = () =>
            !signal.aborted &&
            this.state.childWebViewState != null &&
            this.childDocumentKey === documentKey &&
            this.childWebViewRef.current === webView
        if (this.childChunkRequests.documentKey !== documentKey) {
            this.childChunkRequests = { documentKey, inFlight: 0 }
        }
        if (
            this.childChunkRequests.inFlight >=
            CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX
        ) {
            this.childWebViewRef.current?.injectJavaScript(
                buildMobileSidebarChunksFailureScript({
                    requestId: message.requestId,
                    message: 'Too many chunk requests at once',
                }),
            )
            return
        }
        this.childChunkRequests.inFlight += 1
        // A development source has no cached version; use the ready one.
        const runtimeVersion = message.runtimeVersion?.startsWith('dev-source:')
            ? undefined
            : message.runtimeVersion
        void (async () => {
            const chunksSource =
                await this.background.mobileContentScriptCache.getDrawerChunksSource(
                    message.chunkIds,
                    runtimeVersion,
                )
            if (!isCurrentDocument()) return
            webView?.injectJavaScript(
                buildMobileSidebarChunksInjectionScript({
                    chunksSource,
                    requestId: message.requestId,
                    runtimeVersion: message.runtimeVersion,
                }),
            )
        })()
            .catch((error: unknown) => {
                if (!isCurrentDocument()) return
                if (this.allowChildErrorReport()) {
                    this.services.errorHandling.captureError(error, {
                        context: 'child-webview:sidebar-runtime-chunks-load',
                        errorClass: 'yellow',
                    })
                }
                webView?.injectJavaScript(
                    buildMobileSidebarChunksFailureScript({
                        requestId: message.requestId,
                        message:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    }),
                )
            })
            .finally(() => {
                if (this.childChunkRequests.documentKey === documentKey) {
                    this.childChunkRequests.inFlight -= 1
                }
            })
    }
    /** Drops the runtime source once no child web view needs it. */
    private releaseMobileContentScriptSource = (): void => {
        if (this.state.childWebViewState) return
        this.mobileContentScriptSourceLoad += 1
        this.isLoadingMobileContentScriptSource = false
        if (this.state.mobileContentScriptSource) {
            this.setMobileContentScriptSource(null)
        }
    }
    private handleMainWebViewStartupFailure = (
        errorState: MainWebViewErrorState,
        _reason: string,
    ) => {
        this.clearMainWebViewReadyFallbackTimeout()
        this.setMainWebViewError(errorState)
        this.setIsMainWebViewLoading(false)
    }
    private nativeShareIntentHandledForWebViewUrl: string | null | undefined =
        undefined

    protected onInputsChange(previous: WelcomeScreenLogicProps): void {
        const inputs = this.currentInputs
        if (
            previous.currentAppUrl !== inputs.currentAppUrl ||
            previous.hasShareIntent !== inputs.hasShareIntent ||
            previous.isReady !== inputs.isReady ||
            previous.resetShareIntent !== inputs.resetShareIntent ||
            previous.searchParams.dataUrl !== inputs.searchParams.dataUrl ||
            previous.searchParams.oauthCallbackUrl !==
                inputs.searchParams.oauthCallbackUrl ||
            previous.shareIntent !== inputs.shareIntent ||
            previous.windowDimensions.height !==
                inputs.windowDimensions.height ||
            previous.windowDimensions.width !== inputs.windowDimensions.width
        ) {
            this.runNativeShareIntentHandling()
        }
        if (
            previous.nativeBottomSafeAreaInset !==
            inputs.nativeBottomSafeAreaInset
        ) {
            this.syncNativeSafeAreaInsetToWebViews()
        }
        this.scheduleStateReactions()
    }

    /** Runs the share intent handling when the main web view URL changed since its last run. */
    private handleCurrentWebViewUrlChange = (): void => {
        if (
            this.nativeShareIntentHandledForWebViewUrl ===
            this.state.currentWebViewUrl
        ) {
            return
        }
        this.runNativeShareIntentHandling()
    }

    private runNativeShareIntentHandling(): void {
        this.nativeShareIntentHandledForWebViewUrl =
            this.state.currentWebViewUrl
        this.handleNativeShareIntentChange()
    }

    handleNativeShareIntentChange = (): (() => void) => {
        if (this.hasShareIntent) {
            this.hasResolvedInitialShareIntent = true
        }
        if (!this.hasShareIntent) {
            this.lastHandledShareSignature = null
        }
        const shareSignature = this.hasShareIntent
            ? JSON.stringify({
                  webUrl: this.shareIntent.webUrl ?? null,
                  text: this.shareIntent.text ?? null,
                  files: (this.shareIntent.files ?? []).map((file) => ({
                      path: file.path,
                      mimeType: file.mimeType,
                      fileName: file.fileName,
                  })),
              })
            : null
        const launch = this.shareLaunchState
        const fileSignature = launch.hasShareIntentFiles ? shareSignature : null
        // A repeat must not cancel the request that owns the file reads.
        if (
            fileSignature != null &&
            fileSignature === this.inFlightFileShare?.signature &&
            !this.inFlightFileShare.signal.aborted
        ) {
            return () => {}
        }
        const signal = this.shareIntentRequest.start()
        this.inFlightFileShare = null
        const routeParamUrl = getFirstParamValue(this.searchParams.dataUrl)
        const isRouteParamShareKey =
            routeParamUrl === this.services.nativeRuntime.shareExtensionKey ||
            routeParamUrl === 'memexShareKey'
        const routeParamHttpUrl =
            routeParamUrl && !isRouteParamShareKey
                ? extractFirstHttpUrl(routeParamUrl)
                : undefined
        const sharedIntentUrl = this.hasShareIntent
            ? getSharedHttpUrlFromShareIntent(this.shareIntent)
            : undefined
        const shouldInspectSharedUrlForImage =
            isRouteParamShareKey &&
            sharedIntentUrl != null &&
            isSharedImageUrl(sharedIntentUrl) &&
            !launch.hasShareIntentFiles
        const sharedPageUrl =
            !launch.hasDashboardFileShareIntent &&
            !shouldInspectSharedUrlForImage
                ? sharedIntentUrl
                : undefined
        if (
            isRouteParamShareKey &&
            !this.isReady &&
            !launch.hasNativeDashboardFileShareRoute
        ) {
            if (
                sharedPageUrl &&
                !shouldSkipMobileSharePageTools(sharedPageUrl)
            ) {
                this.startMobileContentScriptCache()
            }
            return () => {
                this.shareIntentRequest.cancel()
            }
        }
        if (fileSignature != null) {
            if (fileSignature === this.lastHandledShareSignature) {
                return () => {}
            }
            this.inFlightFileShare = { signature: fileSignature, signal }
        }
        if (launch.hasDashboardFileShareIntent) {
            this.openDashboardForForwardedShareFiles()
        }
        if (sharedPageUrl) {
            if (this.lastHandledShareSignature !== shareSignature) {
                this.lastHandledShareSignature = shareSignature
                this.openSharedUrlImmediately(sharedPageUrl)
                this.resetShareIntent()
            }
            return () => {
                this.shareIntentRequest.cancel()
            }
        }
        void (async () => {
            let sharedItems: MobileSharedPayloadItem[] = []
            try {
                sharedItems = this.hasShareIntent
                    ? await extractForwardableShareItems(
                          this.shareIntent,
                          this.services.nativeSharedFile,
                      )
                    : []
            } finally {
                if (this.inFlightFileShare?.signal === signal) {
                    this.inFlightFileShare = null
                }
            }
            if (signal.aborted) return
            const firstSharedUrl = sharedItems.find(
                (
                    item,
                ): item is Extract<
                    MobileSharedPayloadItem,
                    {
                        kind: 'url'
                    }
                > => item.kind === 'url',
            )
            const sharedDashboardFileItems = sharedItems.filter(
                (
                    item,
                ): item is Extract<
                    MobileSharedPayloadItem,
                    { kind: 'image' }
                > => item.kind === 'image',
            )
            if (
                shouldInspectSharedUrlForImage &&
                sharedIntentUrl &&
                this.hasShareIntent
            ) {
                if (
                    shareSignature &&
                    this.lastHandledShareSignature === shareSignature
                ) {
                    return
                }
                this.lastHandledShareSignature = shareSignature
                if (signal.aborted) {
                    return
                }
                this.openDashboardForForwardedShareFiles()
                const placeholderId = `pending-mobile-image-fetch:${Date.now()}:${Math.random().toString(36).slice(2)}`
                const share = {
                    id: placeholderId,
                    apiUrl: this.nativeApiUrl,
                    accountGeneration: this.shareAccountGeneration,
                    cancelled: false,
                }
                this.forwardSharedItems(
                    [{ kind: 'image-placeholder', id: placeholderId }],
                    share,
                )
                this.resetShareIntent()
                void this.completeSharedImageUrl(sharedIntentUrl, share)
                return
            }
            if (
                (this.hasDashboardFileShareIntent ||
                    sharedDashboardFileItems.length > 0) &&
                this.hasShareIntent
            ) {
                if (
                    shareSignature &&
                    this.lastHandledShareSignature === shareSignature
                ) {
                    return
                }
                this.lastHandledShareSignature = shareSignature
                if (signal.aborted) {
                    return
                }
                if (!this.isMainWebViewOnDashboard()) {
                    this.openDashboardInMainWebView()
                }
                if (sharedDashboardFileItems.length > 0) {
                    this.forwardSharedItems(sharedDashboardFileItems)
                    this.resetShareIntent()
                }
                return
            }
            if (firstSharedUrl && this.hasShareIntent) {
                if (
                    shareSignature &&
                    this.lastHandledShareSignature === shareSignature
                ) {
                    return
                }
                this.lastHandledShareSignature = shareSignature
                if (signal.aborted) {
                    return
                }
                this.openSharedUrlImmediately(firstSharedUrl.value)
                this.resetShareIntent()
                return
            }
            if (sharedItems.length > 0 && this.hasShareIntent) {
                if (
                    shareSignature &&
                    this.lastHandledShareSignature === shareSignature
                ) {
                    return
                }
                this.lastHandledShareSignature = shareSignature
                if (signal.aborted) {
                    return
                }
                if (!this.state.currentWebViewUrl) {
                    this.openDashboardInMainWebView()
                }
                this.forwardSharedItems(sharedItems)
                this.resetShareIntent()
                return
            }
            if (this.hasShareIntent && isRouteParamShareKey) {
                return
            }
            if (!routeParamHttpUrl) {
                if (
                    !this.state.currentWebViewUrl &&
                    !signal.aborted &&
                    this.rawOAuthCallbackUrl != null &&
                    this.shouldLoadInitialMainWebView()
                ) {
                    const resolvedInitialWebViewUrl =
                        this.initialWebViewUrl ?? this.mobileDashboardUrl
                    this.openUrlInMainWebView(resolvedInitialWebViewUrl)
                }
                return
            }
            if (this.lastHandledRouteParamUrl === routeParamHttpUrl) {
                return
            }
            this.lastHandledRouteParamUrl = routeParamHttpUrl
            this.openSharedUrlImmediately(routeParamHttpUrl)
        })()
        return () => {
            this.shareIntentRequest.cancel()
        }
    }
    private injectForwardedSharePayload = () => {
        const forwardedImageShare = this.forwardedImageShare
        if (
            forwardedImageShare &&
            !this.isCurrentImageShare(forwardedImageShare)
        ) {
            if (
                this.state.forwardedShareItems.some(
                    (item) => item.kind === 'image-placeholder',
                ) ||
                this.lastInjectedShareNonce !== this.state.forwardedShareNonce
            ) {
                this.cancelSharedImage(forwardedImageShare)
            } else {
                this.forwardSharedItems([])
            }
        }
        const webView = this.webViewRef.current
        if (!this.state.isWebViewLoaded || !webView) {
            return
        }
        const nonce = this.state.forwardedShareNonce
        const items: MobileSharedPayloadItem[] = [
            ...this.cancelledImageShareIds,
        ].map((id) => ({ kind: 'image-cancelled', id }))
        if (nonce && this.lastInjectedShareNonce !== nonce) {
            items.push(...this.state.forwardedShareItems)
        }
        const payload = buildMobileSharedPayload({ items, shareNonce: nonce })
        if (!payload) {
            return
        }
        // Only a Memex page gets the shared items, never another site.
        webView.injectJavaScript(
            buildOriginGuardedScript(
                new URL(this.mobileDashboardUrl).origin,
                this.background.welcome.buildWebViewSharePayloadStorageScript({
                    sharedPayload: payload,
                }),
            ),
        )
        this.lastInjectedShareNonce = nonce ?? null
        this.cancelledImageShareIds.clear()
    }
    private subscribeIncomingOAuthCallbacks = (): (() => void) => {
        return this.services.nativeLinking.subscribeToUrls((url) => {
            this.handleIncomingOAuthCallbackUrl(url)
        })
    }
    private handleInitialOAuthCallbackParam = () => {
        const callbackUrl = resolveOAuthCallbackParam({
            rawValue: this.rawOAuthCallbackUrl,
            expectedCallbackUrl: this.mobileOAuthCallbackUrl,
            lastHandledCallbackUrl: this.lastHandledOAuthCallbackUrl,
        })
        if (!callbackUrl || this.state.currentWebViewUrl == null) {
            return
        }
        this.handleIncomingOAuthCallbackUrl(callbackUrl)
    }
    private startPendingSharedSaveRequest = () => {
        if (!this.state.pendingSharedSaveUrl) {
            return
        }
        if (this.globalLogic.plugins.auth.state.hasAuthSession == null) {
            return
        }
        if (!this.effectiveNativeAuthSession) {
            this.setNativeShareSavePageLoadingState(null)
            this.openAuthWebView(
                'native-share-save-missing-shell-session',
                'child',
            )
            return
        }
        const sharedSaveUrl = this.state.pendingSharedSaveUrl
        this.setPendingSharedSaveUrl(null)
        void this.startNativeShareSaveRequest(sharedSaveUrl)
    }
    private injectChildContentScriptWhenReady = (): void => {
        const childWebViewState = this.state.childWebViewState
        const childDocumentReadyState = this.state.childDocumentReadyState
        const childUrl = childDocumentReadyState?.url
        const shouldInjectUrl = childUrl
            ? shouldInjectMobileContentScriptIntoUrl(
                  childUrl,
                  this.mobileDashboardUrl,
              )
            : false
        if (childWebViewState) {
            const gateLogKey = [
                childUrl ?? '',
                childWebViewState.url,
                childWebViewState.openedUrl,
                childWebViewState.isLoading ? 'loading' : 'loaded',
                childDocumentReadyState?.documentId ?? 'no-document',
                this.state.mobileContentScriptSource ? 'source' : 'no-source',
                shouldInjectUrl ? 'injectable' : 'not-injectable',
                childWebViewState.isRuntimeReady ? 'ready' : 'not-ready',
            ].join('|')
            if (this.lastChildRuntimeInjectionGateLogKey !== gateLogKey) {
                this.lastChildRuntimeInjectionGateLogKey = gateLogKey
                console.log('[mobile-share-startup] child runtime gate', {
                    childUrl,
                    configuredChildUrl: childWebViewState.url,
                    openedUrl: childWebViewState.openedUrl,
                    childIsLoading: childWebViewState.isLoading,
                    childIsRuntimeReady: childWebViewState.isRuntimeReady,
                    childDocumentId:
                        childDocumentReadyState?.documentId ?? null,
                    hasEffectiveNativeAuthSession:
                        this.effectiveNativeAuthSession != null,
                    hasMobileContentScriptSource:
                        this.state.mobileContentScriptSource != null,
                    shouldInjectUrl,
                    runtimeVersion: this.mobileContentScriptRuntimeVersion,
                })
            }
        }
        if (
            !childWebViewState ||
            !childDocumentReadyState ||
            !childUrl ||
            !this.state.mobileContentScriptSource ||
            !shouldInjectUrl
        ) {
            return
        }
        this.injectMobileContentScriptIntoChildWebView(
            childUrl,
            childDocumentReadyState.documentId,
        )
    }
    /**
     * Shows the child page when its first load ended, so the page does not
     * wait for the runtime's UI. A runtime that gets ready before the load
     * ends shows it too. A painted page is on screen by then, so a slow site
     * does not show a blank page.
     */
    private revealChildPageAfterFirstLoad = (): void => {
        const childWebViewState = this.state.childWebViewState
        if (
            !childWebViewState ||
            childWebViewState.isPageRevealed ||
            (childWebViewState.isLoading && !childWebViewState.isRuntimeReady)
        ) {
            return
        }
        this.setChildWebViewState((state) =>
            state ? { ...state, isPageRevealed: true } : state,
        )
    }
    /** Mounts the child web view one frame after its loading overlay shows. */
    private mountChildWebViewAfterLoadingFrame = (): void => {
        this.cancelChildWebViewMountFrame()
        const childWebViewState = this.state.childWebViewState
        if (!childWebViewState) return
        this.startMobileContentScriptCache()
        if (this.state.shouldMountChildWebView) {
            return
        }

        this.childWebViewMountFrame = requestAnimationFrame(() => {
            this.childWebViewMountFrame = null
            if (this.state.childWebViewState !== childWebViewState) {
                return
            }
            this.setState({ shouldMountChildWebView: true })
        })
    }
    private cancelChildWebViewMountFrame = (): void => {
        if (this.childWebViewMountFrame != null) {
            cancelAnimationFrame(this.childWebViewMountFrame)
            this.childWebViewMountFrame = null
        }
    }
    private refreshChildContentScriptSourceIfMissing = () => {
        const childUrl =
            this.state.childWebViewState?.navigationState?.url ??
            this.state.childWebViewState?.url ??
            this.state.childWebViewState?.openedUrl
        if (
            !childUrl ||
            !shouldInjectMobileContentScriptIntoUrl(
                childUrl,
                this.mobileDashboardUrl,
            ) ||
            this.state.mobileContentScriptSource
        ) {
            return
        }
        this.refreshMobileContentScriptForChildUrl(childUrl)
    }
    private handlePendingAuthRequired = () => {
        if (this.globalLogic.plugins.auth.state.hasAuthSession == null) {
            return
        }
        const pendingAuthRequired = this.pendingAuthRequired
        this.pendingAuthRequired = null
        if (
            !pendingAuthRequired ||
            this.globalLogic.plugins.auth.state.currentAuthSession ||
            this.globalLogic.plugins.auth.state.hasAuthSession
        ) {
            return
        }
        this.openAuthWebView(
            pendingAuthRequired.reason,
            pendingAuthRequired.openerSurface,
        )
    }
    private handleNativeAuthSessionBackendMismatch = () => {
        if (!this.nativeAuthSession || this.nativeAuthSessionMatchesApiUrl) {
            return
        }
        this.openAuthWebView('native-auth-session-backend-mismatch', 'child')
    }
    private handleMissingChildAuthSession = () => {
        if (
            !this.state.childWebViewState ||
            this.state.childWebViewState.error ||
            this.globalLogic.plugins.auth.state.hasAuthSession == null ||
            this.effectiveNativeAuthSession
        ) {
            return
        }
        this.openAuthWebView('child-webview-missing-shell-session', 'child')
    }
    private handleInitialNativeAuthRouting = () => {
        if (
            this.shouldWaitForInitialShareIntent ||
            this.state.childWebViewState ||
            this.state.pendingSharedSaveUrl ||
            this.state.nativeShareSavePageLoadingState ||
            this.state.saveUrlRequestFailureState
        ) {
            return
        }
        if (this.initialSharedUrl || this.rawOAuthCallbackUrl) {
            return
        }
        if (this.globalLogic.plugins.auth.state.hasAuthSession == null) {
            return
        }
        if (!this.state.currentWebViewUrl) {
            this.openDashboardInMainWebView()
        }
    }
    private subscribeMobileBackHandler = (): (() => void) => {
        return this.services.nativeInteraction.subscribeToHardwareBackPress(
            this.handleHardwareBackPress,
        )
    }
    /** Closes the visible page's topmost overlay first, then navigates back. */
    private handleHardwareBackPress = (): boolean => {
        if (this.state.childWebViewState && this.state.sidebarPanel.isOpen) {
            if (this.isSidebarViewReady && this.sidebarViewHasOpenOverlay) {
                this.dispatchBrowserBridgeMessageToWebView('sidebar', {
                    type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
                })
            } else {
                this.closeSidebarPanel()
            }
            return true
        }
        const surface = this.state.childWebViewState ? 'child' : 'main'
        const hasOpenOverlay =
            surface === 'child'
                ? this.childWebViewHasOpenOverlay
                : this.mainWebViewHasOpenOverlay
        if (hasOpenOverlay) {
            this.dispatchBrowserBridgeMessageToWebView(surface, {
                type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
            })
            return true
        }
        return this.handleMobileBackNavigationRequest({
            consumeUnhandled: false,
        })
    }
    private loadMobileActionSidebarVisibility = (): (() => void) => {
        const signal = this.sidebarVisibilityRequest.start()
        this.setState({
            loadSidebarVisibilityState: 'running',
            loadSidebarVisibilityError: null,
        })
        this.background.welcome
            .getMobileActionSidebarVisibility()
            .then((isVisible) => {
                if (signal.aborted) {
                    return
                }
                if (isVisible != null) {
                    this.setMobileActionSidebarVisible(isVisible)
                }
                this.setState({ loadSidebarVisibilityState: 'success' })
            })
            .catch((error) => {
                if (signal.aborted) return
                this.services.errorHandling.captureError(error, {
                    context: 'Failed to load mobile action sidebar visibility',
                    errorClass: 'yellow',
                })
                this.setState({
                    loadSidebarVisibilityState: 'error',
                    loadSidebarVisibilityError:
                        error instanceof Error ? error.message : String(error),
                })
            })
        return () => {
            this.sidebarVisibilityRequest.cancel()
        }
    }
    private get mobileOAuthCallbackUrl() {
        return this.services.nativeRuntime.getMobileOAuthCallbackUrl()
    }
    private get isIosPlatform() {
        return this.services.nativeRuntime.platform === 'ios'
    }
    private get isNativeDesktop() {
        return this.services.nativeHostEnvironment.isNativeDesktopHost()
    }
    private isNativeTablet(
        windowDimensions: WelcomeScreenLogicProps['windowDimensions'],
    ) {
        return this.isIosPlatform
            ? this.services.nativeHostEnvironment.isNativeTabletHost()
            : isTabletSizedViewport({
                  viewportWidth: windowDimensions.width,
                  viewportHeight: windowDimensions.height,
              })
    }
    private getHostEnvironment(
        windowDimensions: WelcomeScreenLogicProps['windowDimensions'],
    ): HostEnvironment {
        const deviceType: NativeMobileDeviceType = this.isNativeDesktop
            ? 'desktop'
            : this.isNativeTablet(windowDimensions)
              ? 'tablet'
              : 'phone'
        return {
            presentation: deviceType === 'desktop' ? 'web' : 'touch',
            deviceType,
            capabilities: {
                nativeShell: true,
                nativeOAuth: true,
                nativePurchases: deviceType !== 'desktop',
                nativeRestorePurchases: deviceType !== 'desktop',
                nativeShare: true,
                nativeBrowser: true,
                nativeKeyboardAvoidance:
                    this.services.nativeRuntime.platform === 'ios',
            },
        }
    }
    /** Only Memex's own pages (main and auth web views) learn the instance and may switch it; the child web view shows other sites. */
    private getMainHostEnvironment(
        hostEnvironment: HostEnvironment,
        instance: HostEnvironment['instance'],
    ): HostEnvironment {
        if (!instance) {
            return hostEnvironment
        }
        return {
            ...hostEnvironment,
            capabilities: {
                ...hostEnvironment.capabilities,
                nativeInstanceSelection: true,
            },
            instance,
        }
    }
    private get mobileDashboardUrl() {
        return getWelcomeScreenWebViewUrl(this.services, '/dashboard')
    }
    private get mobileAuthUrl() {
        return getWelcomeScreenWebViewUrl(this.services, '/auth')
    }
    private get directOAuthCallbackUrl() {
        return this.currentAppUrl
            ? extractOAuthCallbackUrl(this.currentAppUrl)
            : null
    }
    private get rawOAuthCallbackUrl() {
        return (
            getFirstParamValue(this.searchParams.oauthCallbackUrl) ??
            this.directOAuthCallbackUrl ??
            undefined
        )
    }
    private get shareLaunchState() {
        return resolveWelcomeScreenShareLaunch(
            this.currentInputs,
            this.services.nativeRuntime.shareExtensionKey,
            this.hasResolvedInitialShareIntent,
        )
    }
    private get initialRouteParamUrl() {
        return this.shareLaunchState.initialRouteParamUrl
    }
    private get shouldWaitForInitialShareIntent() {
        return this.shareLaunchState.shouldWaitForInitialShareIntent
    }
    private get initialSharedUrl() {
        return this.shareLaunchState.initialSharedUrl
    }
    private get hasDashboardFileShareIntent() {
        return this.shareLaunchState.hasDashboardFileShareIntent
    }
    private get initialNativeShareSaveUrl() {
        return this.shareLaunchState.initialNativeShareSaveUrl
    }
    private get initialNativeShareShouldSkipPageTools() {
        return this.shareLaunchState.initialNativeShareShouldSkipPageTools
    }
    private get initialWebViewUrl() {
        return getWelcomeScreenInitialWebViewUrl(
            this.services,
            this.currentInputs,
            this.shareLaunchState,
        )
    }
    private shouldLoadInitialMainWebView = () => {
        return (
            this.rawOAuthCallbackUrl != null ||
            this.effectiveNativeAuthSession != null
        )
    }
    private get mobileContentScriptRuntimeVersion() {
        return this.getMobileContentScriptRuntimeVersion(this.state)
    }
    private getMobileContentScriptRuntimeVersion(
        state: Readonly<WelcomeScreenState>,
    ): string | undefined {
        return this.services.nativeRuntime.isDevelopment &&
            state.mobileContentScriptSource
            ? `dev-source:${state.mobileContentScriptSourceKey}`
            : (state.mobileContentScriptManifestRuntimeVersion ?? undefined)
    }
    private get nativeAuthSession() {
        return this.globalLogic.plugins.auth.state.currentAuthSession
    }
    private get nativeApiUrl() {
        return this.services.nativeRuntime.getNativeMobileApiUrl()
    }
    private get nativeFunctionsUrl() {
        return this.services.nativeRuntime.getNativeMobileFunctionsUrl()
    }
    private get nativePublishableKey() {
        return this.services.nativeRuntime.getNativeMobilePublishableKey()
    }
    private get nativeAuthSessionMatchesApiUrl() {
        return doesAuthSessionMatchApiUrl(
            this.nativeAuthSession,
            this.nativeApiUrl,
        )
    }
    private get effectiveNativeAuthSession() {
        return this.nativeAuthSessionMatchesApiUrl
            ? this.nativeAuthSession
            : null
    }
    private get mobileShellBackground() {
        return this.currentInputs.tokens.background
    }
    private get saveFailureTextPrimary() {
        return this.currentInputs.tokens.foreground
    }
    private get saveFailureTextSecondary() {
        return this.currentInputs.tokens.mutedForeground
    }
    private get saveFailureButtonBackground() {
        return this.currentInputs.tokens.foreground
    }
    private get saveFailureButtonText() {
        return this.currentInputs.tokens.background
    }
    private get saveFailureErrorBackground() {
        return this.currentInputs.tokens.muted
    }
    private get saveFailureSecondaryBorder() {
        return this.currentInputs.tokens.border
    }
    private get saveFailureIconBackground() {
        return this.currentInputs.tokens.destructive
    }
    private get mobileShellStatusBarStyle(): StatusBarStyle {
        return this.globalState.colorTheme === 'dark' ? 'light' : 'dark'
    }
    private getForwardedSharePayload(state: Readonly<WelcomeScreenState>) {
        if (
            this.forwardedImageShare &&
            !this.isCurrentImageShare(this.forwardedImageShare)
        ) {
            return null
        }
        return buildMobileSharedPayload({
            items: state.forwardedShareItems,
            shareNonce: state.forwardedShareNonce,
        })
    }
    private getFailedPageUrl(state: WelcomeScreenState) {
        if (state.mainWebViewError) {
            return state.mainWebViewError.url || state.currentWebViewUrl
        }
        return state.childWebViewState?.error?.url || state.currentWebViewUrl
    }
    resetChildContentScriptInjectionState = () => {
        this.childWebViewHasOpenOverlay = false
        this.lastChildContentScriptInjection = null
        this.failedChildContentScriptInjection = null
        this.childContentScriptInjectionAttempt = null
        this.setChildRuntimeErrorMessage(null)
    }
    removeChildWebViewLoadingOverlay = () => {
        this.childWebViewRef.current?.injectJavaScript(
            buildMobileWebViewLoadingOverlayRemovalScript(),
        )
    }
    private getAuthSessionCompletionKey = (
        session: AuthSessionPayload,
    ): string =>
        `${session.accessToken}:${session.refreshToken}:${session.expiresAt ?? ''}`
    isMainWebViewOnAuthRoute = () => {
        if (!this.state.currentWebViewUrl) {
            return false
        }

        try {
            const url = new URL(this.state.currentWebViewUrl)
            return url.pathname.replace(/\/+$/, '') === '/auth'
        } catch {
            return false
        }
    }
    completeAuthWebViewSignIn = (session: AuthSessionPayload) => {
        const sessionKey = this.getAuthSessionCompletionKey(session)
        this.lastAuthSessionAcceptedAt = Date.now()
        this.setAuthWebViewState(null)
        if (this.lastCompletedAuthWebViewSessionKey !== sessionKey) {
            this.lastCompletedAuthWebViewSessionKey = sessionKey
        }
    }
    hasRecentlyAcceptedAuthSession = () => {
        return (
            this.lastAuthSessionAcceptedAt > 0 &&
            Date.now() - this.lastAuthSessionAcceptedAt <
                POST_AUTH_SESSION_SETTLE_MS
        )
    }
    shouldKeepNativeSessionDuringAuthSettle = () => {
        return (
            this.nativeAuthSession != null &&
            (this.hasRecentlyAcceptedAuthSession() ||
                this.globalLogic.plugins.auth.state.currentUserId != null)
        )
    }
    shouldSuppressAuthPromptForNativeSession = (reason?: string) => {
        return (
            (reason == null ||
                INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason)) &&
            this.shouldKeepNativeSessionDuringAuthSettle()
        )
    }
    shouldIgnoreStaleEmptyAuthSessionSync = (reason?: string) => {
        return this.shouldSuppressAuthPromptForNativeSession(reason)
    }
    refreshMobileContentScriptForChildUrl = (url: string) => {
        if (
            !shouldInjectMobileContentScriptIntoUrl(
                url,
                this.mobileDashboardUrl,
            )
        ) {
            return
        }
        this.lastChildContentScriptRetryAt = Date.now()
        const signal = this.signal
        void (async () => {
            try {
                const cache = this.background.mobileContentScriptCache
                // A ready runtime opens the page at once; its manifest is
                // checked only when stale, and a new version waits for the
                // next open. Without one, the manifest is fetched now.
                if (await cache.getReadySource()) {
                    if (signal.aborted) return
                    await cache.refreshIfStale('page-open')
                    return
                }
                if (signal.aborted) return
                await cache.refreshIfStale('manual')
                if (signal.aborted) return
                const readySource = await cache.getReadySource()
                if (signal.aborted || readySource) {
                    return
                }
                if (this.lastChildContentScriptUnavailableReport === url) {
                    this.showChildRuntimeSourceUnavailable()
                    return
                }
                this.lastChildContentScriptUnavailableReport = url
                this.services.errorHandling.captureError(
                    new Error('Mobile sidebar runtime source unavailable'),
                    {
                        context:
                            'child-webview:sidebar-runtime-source-unavailable',
                        errorClass: 'yellow',
                    },
                )
                this.showChildRuntimeSourceUnavailable()
            } catch (error) {
                this.services.errorHandling.captureError(error, {
                    context: 'child-webview:sidebar-runtime-refresh',
                    errorClass: 'yellow',
                })
                if (!signal.aborted) this.showChildRuntimeSourceUnavailable()
            }
        })()
    }
    prepareChildRuntimeForUrl = (url: string) => {
        this.startMobileContentScriptCache()
        this.resetChildContentScriptInjectionState()
        this.setChildRuntimeErrorMessage(null)
        this.refreshMobileContentScriptForChildUrl(url)
    }
    forwardSharedItems = (
        sharedItems: MobileSharedPayloadItem[],
        imageShare: ForwardedImageShare | null = null,
    ) => {
        this.forwardedImageShare = imageShare
        this.setState({
            forwardedShareItems: sharedItems,
            forwardedShareNonce: createMobileSaveUrlRequestId(),
        })
    }
    private getImageShareAccountId(): string | null {
        const session = this.effectiveNativeAuthSession
        return session ? getJwtSubject(session.accessToken) : null
    }
    private isCurrentImageShare(share: ForwardedImageShare): boolean {
        return (
            !share.cancelled &&
            share.apiUrl === this.nativeApiUrl &&
            share.accountGeneration === this.shareAccountGeneration
        )
    }
    private cancelSharedImage(share: ForwardedImageShare): void {
        if (share.cancelled) return
        share.cancelled = true
        this.cancelledImageShareIds.add(share.id)
        if (this.forwardedImageShare === share) {
            this.forwardSharedItems([])
        }
    }
    private async completeSharedImageUrl(
        url: string,
        share: ForwardedImageShare,
    ): Promise<void> {
        // Resetting the share intent cancels its read. The upload still owns
        // the placeholder until it finishes or the destination changes.
        const signal = this.signal
        if (!this.isCurrentImageShare(share)) {
            this.cancelSharedImage(share)
            this.injectForwardedSharePayload()
            return
        }
        const userId = this.getImageShareAccountId()
        let item: Extract<MobileSharedPayloadItem, { kind: 'image' | 'url' }>
        try {
            item = await this.saveSharedImageUrlForDashboard(
                url,
                share.id,
                share,
            )
        } catch (error) {
            this.services.errorHandling.captureError(error, {
                context: 'mobile-share:image-url-save',
                errorClass: 'yellow',
            })
            item = { kind: 'url', value: url, placeholderId: share.id }
        }
        if (signal.aborted) return
        if (!this.isCurrentImageShare(share)) {
            this.cancelSharedImage(share)
            this.injectForwardedSharePayload()
            return
        }
        this.forwardSharedItems(
            [{ ...item, recipientUserId: userId ?? undefined }],
            share,
        )
    }
    saveSharedImageUrlForDashboard = async (
        url: string,
        placeholderId: string,
        share?: ForwardedImageShare,
    ): Promise<Extract<MobileSharedPayloadItem, { kind: 'image' | 'url' }>> => {
        const authSession = this.effectiveNativeAuthSession
        if (!authSession) {
            return { kind: 'url', value: url, placeholderId }
        }

        const apiUrl = this.nativeApiUrl
        const userId = getJwtSubject(authSession.accessToken)
        const saveAuthSession = shouldRefreshNativeAuthSessionBeforeSave(
            authSession,
        )
            ? await this.refreshNativeSaveSession(authSession)
            : authSession
        if (
            this.effectiveNativeAuthSession !== saveAuthSession ||
            this.nativeApiUrl !== apiUrl ||
            (share && !this.isCurrentImageShare(share))
        ) {
            throw new Error('Your sign-in changed. Share the image again.')
        }

        const imageItem = await this.services.welcomeCloud.saveSharedImageUrl({
            url,
            functionsUrl: this.nativeFunctionsUrl,
            publishableKey: this.nativePublishableKey,
            authSession: saveAuthSession,
        })

        const currentAuth = this.effectiveNativeAuthSession
        if (
            !currentAuth ||
            getJwtSubject(currentAuth.accessToken) !== userId ||
            this.nativeApiUrl !== apiUrl
        ) {
            throw new Error('Your sign-in changed. Share the image again.')
        }

        if (!imageItem) {
            return { kind: 'url', value: url, placeholderId }
        }

        return {
            ...imageItem,
            placeholderId,
        }
    }
    showSharedFilePreparationLoader = () => {
        this.pendingChildWebViewOpen = null
        this.dashboardReturnState = null
        this.latestMainNavigationState = null
        this.setPendingSharedSaveUrl(null)
        this.setNativeShareSavePageLoadingState(null)
        this.setSaveUrlRequestFailureState(null)
        this.setSaveUrlSentPillState(null)
        this.setChildWebViewState(null)
        this.setMainWebViewError(null)
        this.setIsWebViewLoaded(false)
        this.setCurrentWebViewUrl(null)
        this.setIsMainWebViewLoading(true)
    }
    openDashboardForForwardedShareFiles = () => {
        this.pendingChildWebViewOpen = null
        this.dashboardReturnState = null
        this.setPendingSharedSaveUrl(null)
        this.setNativeShareSavePageLoadingState(null)
        this.setSaveUrlRequestFailureState(null)
        this.setSaveUrlSentPillState(null)
        this.setChildWebViewState(null)
        this.setMainWebViewError(null)
        if (this.isMainWebViewOnDashboard()) {
            return
        }
        this.latestMainNavigationState = null
        this.openDashboardInMainWebView()
    }
    openSharedUrlImmediately = (url: string) => {
        this.setState({
            sharedSavePage:
                this.state.sharedSavePage?.url === url
                    ? this.state.sharedSavePage
                    : { id: createMobileSaveUrlRequestId(), url },
            pendingSharedSaveUrl: url,
        })
        this.startPendingSharedSaveRequest()
        this.nativeShareSaveCompletedForCurrentChild = false
        this.pendingChildWebViewOpen = null
        if (shouldSkipMobileSharePageTools(url)) {
            this.dashboardReturnState = null
            this.resetChildContentScriptInjectionState()
            this.setNativeShareSavePageLoadingState('saving')
            this.setChildRuntimeErrorMessage(null)
            this.setSaveUrlRequestFailureState(null)
            this.setSaveUrlSentPillState(null)
            this.setChildWebViewState(null)
            this.setMainWebViewError(null)
            if (!this.isMainWebViewOnDashboard()) {
                this.latestMainNavigationState = null
                this.openDashboardInMainWebView()
            }
            return
        }
        this.dashboardReturnState = createMobileDashboardReturnState({
            dashboardUrl: this.mobileDashboardUrl,
            openedUrl: url,
            returnToDashboard: true,
        })
        this.setNativeShareSavePageLoadingState('saving')
        this.setSaveUrlRequestFailureState(null)
        this.setSaveUrlSentPillState(null)
        this.childMainFrameUrl = null
        this.childMainFrameTitle = null
        this.setState({
            childWebViewState: createInitialSharedUrlChildWebViewState(url),
            childDocumentReadyState: null,
            shouldMountChildWebView: false,
        })
        this.prepareChildRuntimeForUrl(url)
        this.setMainWebViewError(null)
    }
    scheduleSaveUrlSentPillDismiss = (
        id: string,
        delayMs = MOBILE_SAVE_URL_SENT_PILL_MS,
    ) => {
        if (this.saveUrlSentPillTimeout) {
            clearTimeout(this.saveUrlSentPillTimeout)
        }
        this.saveUrlSentPillTimeout = setTimeout(() => {
            this.setSaveUrlSentPillState((state) =>
                state?.id === id ? null : state,
            )
            this.saveUrlSentPillTimeout = null
        }, delayMs)
    }
    showSaveUrlSentPill = (url: string) => {
        const nextState = createSaveUrlSentPillState(url)
        if (this.saveUrlSentPillTimeout) {
            clearTimeout(this.saveUrlSentPillTimeout)
            this.saveUrlSentPillTimeout = null
        }
        this.setSaveUrlSentPillState(nextState)
        this.scheduleSaveUrlSentPillDismiss(
            nextState.id,
            MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS,
        )
    }
    scheduleNativeShareSaveReturn = () => {
        if (this.state.sharedSavePage) return
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
        }
        console.log('[mobile-share-startup] scheduling saved overlay hide', {
            delayMs: MOBILE_SAVE_URL_SENT_PILL_MS,
            savePageState: this.state.nativeShareSavePageLoadingState,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        this.nativeShareSaveReturnTimeout = setTimeout(() => {
            console.log('[mobile-share-startup] saved overlay hide fired', {
                savePageState: this.state.nativeShareSavePageLoadingState,
                hasChildWebViewState: this.state.childWebViewState != null,
                savedUrlSource: this.state.childWebViewState?.savedUrlSource,
                globalHasAuthSession:
                    this.globalLogic.plugins.auth.state.hasAuthSession,
                hasNativeAuthSession: this.nativeAuthSession != null,
                hasEffectiveNativeAuthSession:
                    this.effectiveNativeAuthSession != null,
            })
            this.nativeShareSaveReturnTimeout = null
            this.setNativeShareSavePageLoadingState(null)
        }, MOBILE_SAVE_URL_SENT_PILL_MS)
    }
    failSavedChildRuntime = (errorMessage: string) => {
        if (
            this.state.nativeShareSavePageLoadingState !== 'saved' ||
            !this.state.childWebViewState
        ) {
            return
        }
        console.log('[mobile-share-startup] child runtime failed after save', {
            errorMessage,
            childUrl: this.state.childWebViewState.url,
            childNavigationUrl:
                this.state.childWebViewState.navigationState?.url,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        this.setChildRuntimeErrorMessage(errorMessage)
    }
    /** The reader opened without its sidebar runtime: tell the person, in the share flow as before. */
    private showChildRuntimeSourceUnavailable = () => {
        if (
            this.state.nativeShareSavePageLoadingState != null ||
            this.state.sharedSavePage != null
        ) {
            this.failSavedChildRuntime(
                'Saved, but the page tools failed to load.',
            )
            return
        }
        if (!this.state.childWebViewState) {
            return
        }
        this.setChildRuntimeErrorMessage(MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE)
    }
    injectJavaScriptIntoWebViewSurface = (
        target: MobileBrowserWebViewSurface,
        script: string,
    ) => {
        const targetWebView =
            target === 'child'
                ? this.childWebViewRef.current
                : target === 'auth'
                  ? this.authWebViewRef.current
                  : target === 'sidebar'
                    ? this.sidebarWebViewRef.current
                    : target === 'bridge'
                      ? null
                      : this.webViewRef.current
        targetWebView?.injectJavaScript(script)
    }
    /** Memex pages in the main and sidebar web views lift their bottom bars above the Android navigation bar. */
    private syncNativeSafeAreaInsetToWebViews = () => {
        const script = buildOriginGuardedScript(
            new URL(this.mobileDashboardUrl).origin,
            buildNativeSafeAreaInsetScript(
                this.currentInputs.nativeBottomSafeAreaInset,
            ),
        )
        this.webViewRef.current?.injectJavaScript(script)
        this.sidebarWebViewRef.current?.injectJavaScript(script)
    }
    syncShellThemeToWebViews = () => {
        if (this.globalState.colorThemePreference !== 'system') {
            return
        }

        const script = buildMobileShellColorThemeSyncDispatchScript(
            createMobileShellColorThemeSyncMessage(this.globalState.colorTheme),
        )
        this.webViewRef.current?.injectJavaScript(script)
        this.childWebViewRef.current?.injectJavaScript(script)
        this.sidebarWebViewRef.current?.injectJavaScript(script)
    }
    dispatchOAuthResult = (
        result: MobileOAuthBridgeResult,
        target: MobileBrowserWebViewSurface = 'main',
    ) => {
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileOAuthResultDispatchScript(
                result,
                new URL(this.mobileAuthUrl).origin,
            ),
        )
    }
    closeOAuthOverlay = (error?: string) => {
        const overlayState = this.state.oauthOverlayState
        if (!overlayState) return
        this.setOAuthOverlayState(null)
        this.nativeSignInInFlight = false
        if (error && overlayState.mode === 'bridge' && overlayState.requestId) {
            this.dispatchOAuthResult(
                {
                    requestId: overlayState.requestId,
                    provider: overlayState.provider,
                    error,
                },
                overlayState.targetSurface,
            )
        }
    }
    navigateWebViewToOAuthCompletion = (callbackUrl: string) => {
        if (new URL(callbackUrl).searchParams.has('memex_native_oauth')) {
            this.pendingNativeOAuthResume = callbackUrl
        }
        const completionUrl = buildWebOAuthCompletionUrl({
            callbackUrl,
            mobileOAuthCallbackUrl: this.mobileOAuthCallbackUrl,
            mobileAuthUrl: this.mobileAuthUrl,
            mobilePlatform: this.services.nativeRuntime.platform,
        })
        const serializedUrl = JSON.stringify(completionUrl)
        this.webViewRef.current?.injectJavaScript(
            `window.location.assign(${serializedUrl}); true;`,
        )
    }
    completeNativeOAuthSession = async (
        callbackUrl: string,
    ): Promise<AuthSessionPayload> => {
        const session =
            await this.services.nativeOAuth.completeFromCallbackUrl(callbackUrl)
        this.globalLogic.plugins.auth.setNativeAuthSession(session)
        return session
    }
    private resumeNativeOAuth = async (pageUrl: string) => {
        const page = new URL(pageUrl)
        const authPage = new URL(this.mobileAuthUrl)
        if (
            page.origin !== authPage.origin ||
            page.pathname !== authPage.pathname ||
            page.searchParams.get('resumeNativeOAuth') !== '1'
        )
            return
        const callbackUrl =
            this.pendingNativeOAuthResume || this.rawOAuthCallbackUrl
        if (
            !callbackUrl ||
            callbackUrl === this.resumedNativeOAuthUrl ||
            !isMatchingOAuthCallbackUrl(
                callbackUrl,
                this.mobileOAuthCallbackUrl,
            )
        )
            return
        const callback = new URL(callbackUrl)
        const provider = callback.searchParams.get('memex_native_provider')
        if (
            !callback.searchParams.has('memex_native_oauth') ||
            (provider !== 'apple' &&
                provider !== 'google' &&
                provider !== 'twitter')
        )
            return
        this.pendingNativeOAuthResume = null
        this.resumedNativeOAuthUrl = callbackUrl
        const result = { requestId: '', provider, resumed: true } as const
        const signal = this.signal
        try {
            const session = await this.completeNativeOAuthSession(callbackUrl)
            if (signal.aborted) return
            this.dispatchOAuthResult({ ...result, session })
        } catch (error) {
            if (signal.aborted) return
            this.dispatchOAuthResult({
                ...result,
                ...nativeOAuthFailure(error),
            })
        }
    }
    handleOAuthOverlayCallback = (callbackUrl: string) => {
        const overlayState = this.state.oauthOverlayState
        if (!overlayState) {
            return
        }
        this.setOAuthOverlayState(null)
        if (overlayState.mode === 'bridge' && overlayState.requestId) {
            const signal = this.signal
            void this.completeNativeOAuthSession(callbackUrl)
                .then((session) => {
                    if (signal.aborted) return
                    this.dispatchOAuthResult(
                        {
                            requestId: overlayState.requestId!,
                            provider: overlayState.provider,
                            session,
                        },
                        overlayState.targetSurface,
                    )
                })
                .catch((error) => {
                    if (!(error instanceof OAuthTwoFactorRequired)) {
                        this.services.errorHandling.captureError(error, {
                            context: 'mobile-oauth:overlay-completion',
                            errorClass: 'yellow',
                        })
                    }
                    if (signal.aborted) return
                    this.dispatchOAuthResult(
                        {
                            requestId: overlayState.requestId!,
                            provider: overlayState.provider,
                            ...nativeOAuthFailure(error),
                        },
                        overlayState.targetSurface,
                    )
                })
                .finally(() => {
                    this.nativeSignInInFlight = false
                })
            return
        }
        this.nativeSignInInFlight = false
        this.navigateWebViewToOAuthCompletion(callbackUrl)
    }
    handlePendingExternalOAuthCallback = (callbackUrl: string): boolean => {
        const pendingOAuth = this.pendingExternalOAuth
        if (!pendingOAuth) {
            return false
        }
        this.pendingExternalOAuth = null
        this.nativeSignInInFlight = false
        if (pendingOAuth.mode === 'bridge' && pendingOAuth.requestId) {
            const signal = this.signal
            void this.completeNativeOAuthSession(callbackUrl)
                .then((session) => {
                    if (signal.aborted) return
                    this.dispatchOAuthResult({
                        requestId: pendingOAuth.requestId!,
                        provider: pendingOAuth.provider,
                        session,
                    })
                })
                .catch((error) => {
                    if (signal.aborted) return
                    this.dispatchOAuthResult({
                        requestId: pendingOAuth.requestId!,
                        provider: pendingOAuth.provider,
                        ...nativeOAuthFailure(error),
                    })
                })
            return true
        }
        this.navigateWebViewToOAuthCompletion(callbackUrl)
        return true
    }
    handleIncomingOAuthCallbackUrl = (callbackUrl: string): boolean => {
        if (
            !isMatchingOAuthCallbackUrl(
                callbackUrl,
                this.mobileOAuthCallbackUrl,
            )
        ) {
            return false
        }
        if (this.lastHandledOAuthCallbackUrl === callbackUrl) {
            return true
        }
        this.lastHandledOAuthCallbackUrl = callbackUrl
        // Every sign-in the app starts names its pending request in the
        // callback, which native checks before it accepts a session. Anyone
        // can open any other callback, so it never reaches a Memex page.
        if (!isNativeOAuthCallbackUrl(callbackUrl)) {
            return true
        }
        if (this.handlePendingExternalOAuthCallback(callbackUrl)) {
            return true
        }
        if (this.state.oauthOverlayState) {
            this.handleOAuthOverlayCallback(callbackUrl)
            return true
        }
        if (new URL(callbackUrl).searchParams.has('memex_native_oauth')) {
            if (this.nativeSignInInFlight) return true
            this.pendingNativeOAuthResume = callbackUrl
        }
        if (!this.state.isWebViewLoaded) {
            this.openUrlInMainWebView(
                buildWebOAuthCompletionUrl({
                    callbackUrl,
                    mobileOAuthCallbackUrl: this.mobileOAuthCallbackUrl,
                    mobileAuthUrl: this.mobileAuthUrl,
                    mobilePlatform: this.services.nativeRuntime.platform,
                }),
            )
            return true
        }
        this.navigateWebViewToOAuthCompletion(callbackUrl)
        return true
    }
    runNativeOAuth = async (
        request: MobileOAuthBridgeRequest,
        target: MobileBrowserWebViewSurface = 'main',
    ) => {
        if (this.nativeSignInInFlight) {
            this.dispatchOAuthResult(
                {
                    requestId: request.requestId,
                    provider: request.provider,
                    error: 'Another OAuth request is already in progress',
                },
                target,
            )
            return
        }
        const signal = this.signal
        this.nativeSignInInFlight = true
        let unsubscribeAuthSession: (() => void) | null = null
        let overlayOpened = false
        try {
            if (
                !isMatchingOAuthCallbackUrl(
                    request.returnUrl,
                    this.mobileOAuthCallbackUrl,
                )
            ) {
                throw new Error('Unregistered mobile sign-in callback')
            }
            const authorizeUrl =
                await this.services.nativeOAuth.requestAuthorizeUrl({
                    provider: request.provider,
                    callbackUrl: this.mobileOAuthCallbackUrl,
                    scopes: request.scopes,
                    linkAccessToken: request.linkAccessToken,
                })
            if (signal.aborted) return
            if (
                shouldUseEmbeddedOAuthOverlay(
                    request.provider,
                    this.services.nativeRuntime.platform,
                )
            ) {
                this.setOAuthOverlayState({
                    mode: 'bridge',
                    provider: request.provider,
                    requestId: request.requestId,
                    callbackUrl: request.returnUrl,
                    authorizeUrl,
                    targetSurface: target,
                    error: null,
                })
                overlayOpened = true
                return
            }
            let capturedDeepLinkUrl: string | null = null
            unsubscribeAuthSession =
                this.services.nativeLinking.subscribeToUrls((url) => {
                    if (isMatchingOAuthCallbackUrl(url, request.returnUrl)) {
                        capturedDeepLinkUrl = url
                    }
                })
            const authSessionResult =
                await this.services.nativeAuthBrowser.openAuthSession(
                    authorizeUrl,
                    request.returnUrl,
                )
            const resultUrl =
                authSessionResult.status === 'success' &&
                typeof authSessionResult.url === 'string'
                    ? authSessionResult.url
                    : null
            const callbackUrl = resultUrl ?? capturedDeepLinkUrl
            if (!callbackUrl) {
                throw new Error(
                    authSessionResult.status === 'cancelled'
                        ? 'OAuth login cancelled'
                        : 'OAuth login failed',
                )
            }
            this.lastHandledOAuthCallbackUrl = callbackUrl
            const session = await this.completeNativeOAuthSession(callbackUrl)
            if (signal.aborted) return
            this.dispatchOAuthResult(
                {
                    requestId: request.requestId,
                    provider: request.provider,
                    session,
                },
                target,
            )
        } catch (error) {
            if (signal.aborted) return
            this.pendingExternalOAuth = null
            this.nativeSignInInFlight = false
            this.dispatchOAuthResult(
                {
                    requestId: request.requestId,
                    provider: request.provider,
                    ...nativeOAuthFailure(error),
                },
                target,
            )
        } finally {
            unsubscribeAuthSession?.()
            if (!overlayOpened) this.nativeSignInInFlight = false
        }
    }
    runNativeOAuthFallback = async (params: {
        authorizeUrl: string
        provider: SupportedMobileOAuthProvider
    }) => {
        if (this.nativeSignInInFlight) {
            return
        }
        const signal = this.signal
        this.nativeSignInInFlight = true
        let authorizeUrl: string
        try {
            authorizeUrl = await this.services.nativeOAuth.requestAuthorizeUrl({
                provider: params.provider,
                callbackUrl: this.mobileOAuthCallbackUrl,
                scopes:
                    new URL(params.authorizeUrl).searchParams.get('scopes') ||
                    undefined,
            })
            if (signal.aborted) {
                this.nativeSignInInFlight = false
                return
            }
        } catch (error) {
            this.nativeSignInInFlight = false
            this.services.errorHandling.captureError(error, {
                context: 'Start mobile sign-in',
                errorClass: 'yellow',
            })
            if (signal.aborted) return
            const returnUrl = new URL(this.mobileOAuthCallbackUrl)
            returnUrl.searchParams.set(
                'error_description',
                'Could not start sign-in. Please try again.',
            )
            this.navigateWebViewToOAuthCompletion(returnUrl.href)
            return
        }
        if (
            shouldUseEmbeddedOAuthOverlay(
                params.provider,
                this.services.nativeRuntime.platform,
            )
        ) {
            this.setOAuthOverlayState({
                mode: 'fallback',
                provider: params.provider,
                callbackUrl: this.mobileOAuthCallbackUrl,
                authorizeUrl,
                targetSurface: 'main',
                error: null,
            })
            return
        }
        let capturedDeepLinkUrl: string | null = null
        const unsubscribe = this.services.nativeLinking.subscribeToUrls(
            (url) => {
                if (
                    isMatchingOAuthCallbackUrl(url, this.mobileOAuthCallbackUrl)
                ) {
                    capturedDeepLinkUrl = url
                }
            },
        )
        // Keep the browser result available if the screen restarts.
        this.pendingOAuthFallbackCallback = (async () => {
            try {
                const authSessionResult =
                    await this.services.nativeAuthBrowser.openAuthSession(
                        authorizeUrl,
                        this.mobileOAuthCallbackUrl,
                    )
                const resultUrl =
                    authSessionResult.status === 'success' &&
                    typeof authSessionResult.url === 'string'
                        ? authSessionResult.url
                        : null
                return resultUrl ?? capturedDeepLinkUrl
            } finally {
                unsubscribe()
                this.nativeSignInInFlight = false
            }
        })()
        return this.resumePendingOAuthFallback(signal)
    }
    private async resumePendingOAuthFallback(
        signal: AbortSignal,
    ): Promise<void> {
        const pendingCallback = this.pendingOAuthFallbackCallback
        if (!pendingCallback) return
        try {
            const callbackUrl = await pendingCallback
            if (
                signal.aborted ||
                this.pendingOAuthFallbackCallback !== pendingCallback
            )
                return
            if (callbackUrl) this.navigateWebViewToOAuthCompletion(callbackUrl)
        } catch {
            // A failed browser session leaves the sign-in page open.
        } finally {
            if (
                !signal.aborted &&
                this.pendingOAuthFallbackCallback === pendingCallback
            ) {
                this.pendingOAuthFallbackCallback = null
            }
        }
    }
    /** The purchase account is the native session's user, never one a page names. */
    runNativeUpgrade = async (
        params: {
            requestId: string
            source: string
        },
        target: MobileBrowserWebViewSurface = 'main',
    ) => {
        const signal = this.signal
        let result: MobileUpgradeBridgeResult
        try {
            const authSession = this.effectiveNativeAuthSession
            const userId = authSession
                ? getJwtSubject(authSession.accessToken)
                : null
            if (!userId) {
                throw new Error(
                    'Cannot open upgrade flow without an authenticated user',
                )
            }
            await this.services.revenuecat.syncUser(userId)
            if (signal.aborted) return
            result = await this.services.revenuecat.presentUpgradeOffer(params)
        } catch (error) {
            result = {
                requestId: params.requestId,
                source: params.source,
                status: 'error',
                error: error instanceof Error ? error.message : String(error),
            }
        }
        if (signal.aborted) return
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileUpgradeResultDispatchScript(result),
        )
    }
    runNativeRestorePurchase = async (
        params: {
            requestId: string
            source: string
        },
        target: MobileBrowserWebViewSurface = 'main',
    ) => {
        const signal = this.signal
        let result: MobileRestorePurchaseBridgeResult
        try {
            if (!this.isIosPlatform) {
                throw new Error('Restore purchase is only available on iOS')
            }
            result = await this.services.revenuecat.restorePurchases(params)
        } catch (error) {
            result = {
                requestId: params.requestId,
                source: params.source,
                outcome: 'error',
                error: error instanceof Error ? error.message : String(error),
            }
        }
        if (signal.aborted) return
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileRestorePurchaseResultDispatchScript(result),
        )
    }
    runNativeShare = async (
        params: {
            requestId: string
            source: string
            title?: string
            text?: string
            url?: string
        },
        target: MobileBrowserWebViewSurface = 'main',
    ) => {
        const signal = this.signal
        let result: MobileShareBridgeResult
        try {
            const shareResult = await this.services.nativeShare.share(params)
            result = {
                requestId: params.requestId,
                source: params.source,
                status: shareResult.status,
                activityType: shareResult.activityType,
            }
        } catch (error) {
            result = {
                requestId: params.requestId,
                source: params.source,
                status: 'error',
                error: error instanceof Error ? error.message : String(error),
            }
        }
        if (signal.aborted) return
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileShareResultDispatchScript(result),
        )
    }
    /**
     * The sending frame must be on the instance's origin, and the surface's
     * top-level page on its /auth route. The frame URL alone cannot show the
     * route: Android reports only the sender's origin.
     */
    private isInstanceSelectionRequestAllowed(
        frameUrl: string,
        topLevelUrl: string | null | undefined,
    ): boolean {
        if (
            !topLevelUrl ||
            !isSameOriginAsDashboard(frameUrl, this.mobileDashboardUrl) ||
            !isSameOriginAsDashboard(topLevelUrl, this.mobileDashboardUrl)
        ) {
            return false
        }
        try {
            return ['/auth', '/auth/'].includes(new URL(topLevelUrl).pathname)
        } catch {
            return false
        }
    }
    private dispatchInstanceSelectionFailure = (
        requestId: string,
        error: string,
        target: Extract<MobileBrowserWebViewSurface, 'main' | 'auth'>,
    ) => {
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileSelectInstanceResultDispatchScript(
                { requestId, error },
                new URL(this.mobileDashboardUrl).origin,
            ),
        )
    }
    /** A successful switch reloads the app, so only a failure is reported back to the page. */
    runInstanceSelection = async (
        request: MobileSelectInstanceBridgeRequest,
        target: Extract<MobileBrowserWebViewSurface, 'main' | 'auth'>,
    ) => {
        if (this.isInstanceSelectionInFlight) {
            this.dispatchInstanceSelectionFailure(
                request.requestId,
                'Another server switch is already in progress',
                target,
            )
            return
        }
        const signal = this.signal
        this.isInstanceSelectionInFlight = true
        try {
            const mobileInstance = this.background.mobileInstance
            if (!mobileInstance) {
                throw new Error('This app cannot switch Memex servers')
            }
            await mobileInstance.selectInstance(
                request.origin === null
                    ? null
                    : normalizeMemexInstanceOriginInput(request.origin),
            )
        } catch (error) {
            this.services.errorHandling.captureError(error, {
                context: 'Switch the mobile app to another Memex instance',
                errorClass: 'red',
            })
            if (signal.aborted) return
            this.dispatchInstanceSelectionFailure(
                request.requestId,
                error instanceof Error
                    ? error.message
                    : 'Could not switch the Memex server',
                target,
            )
        } finally {
            this.isInstanceSelectionInFlight = false
        }
    }
    /** Return to the default deployment from the main web view failure screen. */
    returnToDefaultInstance = () =>
        this.executeTask('returnToDefaultInstance', async () => {
            try {
                const mobileInstance = this.background.mobileInstance
                if (!mobileInstance) {
                    throw new Error('This app cannot switch Memex servers')
                }
                await mobileInstance.selectInstance(null)
            } catch (error) {
                this.services.errorHandling.captureError(error, {
                    context:
                        'Return the mobile app to the default deployment after a load failure',
                    errorClass: 'red',
                })
                throw error
            }
        })
    dispatchBrowserBridgeMessageToWebView = (
        target: MobileBrowserWebViewSurface,
        message: MobileNativeDispatchMessage,
    ) => {
        this.injectJavaScriptIntoWebViewSurface(
            target,
            buildMobileNativeBridgeDispatchScript(message),
        )
    }
    handleSaveUrlRequestFailure = (params: {
        requestId: string
        url: string
        errorMessage: string
        errorCode?: string
    }) => {
        this.services.errorHandling.captureError(
            new Error(params.errorMessage),
            {
                context: 'Mobile share URL save request failed',
                errorClass: 'red',
            },
        )
        const failureState = {
            requestId: params.requestId,
            url: params.url,
            errorMessage: params.errorMessage,
            errorCode: params.errorCode,
        }
        console.log('[mobile-share-startup] save failure state', {
            requestId: params.requestId,
            errorMessage: params.errorMessage,
            errorCode: params.errorCode,
            savePageState: this.state.nativeShareSavePageLoadingState,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        this.setState({
            nativeShareSavePageLoadingState: null,
            saveUrlRequestFailureState: failureState,
        })
    }
    armSaveUrlRequestTimeout = (requestId: string) => {
        const request = this.saveUrlRequests[requestId]
        if (!request) {
            return
        }
        const existingTimeout = this.saveUrlRequestTimeouts[requestId]
        if (existingTimeout) {
            clearTimeout(existingTimeout)
        }
        this.saveUrlRequestTimeouts[requestId] = setTimeout(() => {
            const pendingRequest = this.saveUrlRequests[requestId]
            if (!pendingRequest) {
                return
            }
            if (
                pendingRequest.source === 'native-share' &&
                this.state.sharedSavePage?.requestId !== requestId
            ) {
                delete this.saveUrlRequests[requestId]
                delete this.saveUrlRequestTimeouts[requestId]
                return
            }
            console.log('[mobile-share-startup] native share save timeout', {
                source: pendingRequest.source,
                phase: pendingRequest.phase,
                hasEffectiveNativeAuthSession:
                    this.effectiveNativeAuthSession != null,
                savePageState: this.state.nativeShareSavePageLoadingState,
            })
            delete this.saveUrlRequests[requestId]
            delete this.saveUrlRequestTimeouts[requestId]
            if (pendingRequest.source === 'native-share') {
                this.setNativeShareSavePageLoadingState(null)
                this.handleSaveUrlRequestFailure({
                    requestId,
                    url: pendingRequest.url,
                    errorMessage: 'Saving this shared URL timed out.',
                })
                return
            }
            this.dispatchBrowserBridgeMessageToWebView('sidebar', {
                type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
                requestId,
                url: pendingRequest.url,
                ok: false,
                error: 'Saving this shared URL timed out.',
            })
            this.setChildWebViewState((state) =>
                applySaveUrlResultToChildWebViewState(state, {
                    url: pendingRequest.url,
                    ok: false,
                    source: pendingRequest.source,
                }),
            )
        }, MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS)
    }
    markSaveUrlRequestSent = (requestId: string) => {
        const request = this.saveUrlRequests[requestId]
        if (!request) {
            return
        }
        if (request.phase === 'sent') {
            return
        }
        request.phase = 'sent'
        this.armSaveUrlRequestTimeout(requestId)
    }
    failQueuedNativeShareSaveRequest = (
        requestId: string,
        errorMessage: string,
    ) => {
        const request = this.saveUrlRequests[requestId]
        if (!request) {
            return
        }
        delete this.saveUrlRequests[requestId]
        this.setNativeShareSavePageLoadingState(null)
        this.handleSaveUrlRequestFailure({
            requestId,
            url: request.url,
            errorMessage,
        })
    }
    registerSaveUrlRequest = (params: {
        requestId: string
        url: string
        source: SaveUrlRequestState['source']
        phase: SaveUrlRequestState['phase']
    }) => {
        this.saveUrlRequests[params.requestId] = {
            url: params.url,
            source: params.source,
            phase: params.phase,
        }
        if (params.phase === 'sent') {
            this.armSaveUrlRequestTimeout(params.requestId)
        }
    }
    private finishSavedOnlyNativeShareSave = () => {
        this.nativeShareSaveCompletedForCurrentChild = true
        this.resetChildContentScriptInjectionState()
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
            this.nativeShareSaveReturnTimeout = null
        }
        this.setChildRuntimeErrorMessage(null)
        this.setNativeShareSavePageLoadingState('saved')
        this.setChildWebViewState(null)
    }
    buildChildNavigationStateForContentScript = (
        message: MobileBrowserNavigationStateMessage,
    ): MobileBrowserNavigationStateMessage => {
        return {
            ...message,
            canGoBack: message.canGoBack || this.dashboardReturnState != null,
        }
    }
    finishNativeShareSaveRequest = (params: {
        requestId: string
        errorMessage?: string
        errorCode?: string
        lifecycle?: { request: SaveUrlRequestState; signal: AbortSignal }
    }) => {
        const saveRequest = this.saveUrlRequests[params.requestId]
        if (
            !saveRequest ||
            (params.lifecycle && params.lifecycle.request !== saveRequest)
        ) {
            return
        }
        delete this.saveUrlRequests[params.requestId]
        const timeoutId = this.saveUrlRequestTimeouts[params.requestId]
        if (timeoutId) {
            clearTimeout(timeoutId)
            delete this.saveUrlRequestTimeouts[params.requestId]
        }
        if (params.lifecycle?.signal.aborted) return
        const savedUrl = saveRequest.url
        if (
            saveRequest.source === 'native-share' &&
            this.state.sharedSavePage?.requestId !== params.requestId
        ) {
            return
        }
        const saveSucceeded = !params.errorMessage
        const childWebViewState = this.state.childWebViewState
        const shouldDriveSavePageLoadingState =
            saveRequest.source === 'native-share' ||
            this.state.nativeShareSavePageLoadingState === 'saving'
        console.log('[mobile-share-startup] native share save finished', {
            saveSucceeded,
            source: saveRequest.source,
            shouldDriveSavePageLoadingState,
            hasChildWebViewState: childWebViewState != null,
            childIsLoading: childWebViewState?.isLoading,
            childIsRuntimeReady: childWebViewState?.isRuntimeReady,
            savePageState: this.state.nativeShareSavePageLoadingState,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
            errorCode: params.errorCode,
            errorMessage: params.errorMessage,
        })
        this.dispatchBrowserBridgeMessageToWebView('sidebar', {
            type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
            requestId: params.requestId,
            url: savedUrl,
            ok: saveSucceeded,
            error: params.errorMessage,
        })
        if (!saveSucceeded) {
            const finishFailure = () => {
                if (shouldDriveSavePageLoadingState) {
                    this.setNativeShareSavePageLoadingState(null)
                }
                this.setChildWebViewState((state) =>
                    applySaveUrlResultToChildWebViewState(state, {
                        url: savedUrl,
                        ok: false,
                        source: saveRequest.source,
                    }),
                )
                this.handleSaveUrlRequestFailure({
                    requestId: params.requestId,
                    url: savedUrl,
                    errorMessage:
                        params.errorMessage ?? 'Saving this shared URL failed.',
                    errorCode: params.errorCode,
                })
            }
            finishFailure()
            return
        }
        const finishSuccess = () => {
            if (
                saveRequest.source === 'native-share' &&
                shouldSkipMobileSharePageTools(savedUrl)
            ) {
                this.finishSavedOnlyNativeShareSave()
                return
            }
            if (saveRequest.source === 'native-share') {
                this.nativeShareSaveCompletedForCurrentChild = true
            }
            if (shouldDriveSavePageLoadingState) {
                this.setNativeShareSavePageLoadingState('saved')
                if (this.state.childWebViewState?.isRuntimeReady === true) {
                    this.scheduleNativeShareSaveReturn()
                }
            }
            this.setChildWebViewState((state) =>
                state
                    ? applySaveUrlResultToChildWebViewState(state, {
                          url: savedUrl,
                          ok: true,
                          source: saveRequest.source,
                      })
                    : createSavedChildWebViewState(savedUrl),
            )
            this.childWebViewRef.current?.injectJavaScript(
                buildMobileSavedUrlInjectionScript(savedUrl),
            )
        }
        finishSuccess()
    }
    connectSaveQueue = () => {
        const queue = this.background.linkSaveQueue
        queue.configureAuth({
            getSession: () =>
                this.globalLogic.plugins.auth.state.currentAuthSession,
            acceptRefresh: (previous, refreshed) => {
                if (
                    this.globalLogic.plugins.auth.state.currentAuthSession !==
                    previous
                )
                    return false
                this.globalLogic.plugins.auth.setNativeAuthSession(refreshed)
                return true
            },
        })
        const sync = () => this.setState({ linkSaveQueue: queue.getSnapshot() })
        sync()
        const unsubscribe = queue.subscribe((event) => {
            sync()
            if (
                event.type === 'sent' &&
                this.state.sharedSavePage?.requestId === event.id
            ) {
                this.setState({
                    sharedSavePage: {
                        ...this.state.sharedSavePage,
                        processingRequestId: event.processingRequestId,
                    },
                })
                this.finishNativeShareSaveRequest({ requestId: event.id })
            } else if (event.type === 'sent') {
                delete this.saveUrlRequests[event.id]
            }
            if (event.type === 'sent') {
                this.pendingDashboardRefreshAfterLinkSave = true
                this.refreshDashboardAfterLinkSave()
            }
        })
        return () => {
            unsubscribe()
            queue.configureAuth(null)
        }
    }
    syncSaveQueueSession = () => {
        this.background.linkSaveQueue.resume()
    }
    retryQueuedSave = async (id: string) => {
        await this.background.linkSaveQueue.retry(id)
    }
    resumeSaveQueue = () => this.background.linkSaveQueue.resume()
    startNativeShareSaveRequest = async (url: string) => {
        if (!this.effectiveNativeAuthSession) return
        const activeSave = this.state.sharedSavePage
        if (
            activeSave?.url === url &&
            (activeSave.queued ||
                (activeSave.requestId &&
                    this.saveUrlRequests[activeSave.requestId]))
        )
            return
        const requestId = createMobileSaveUrlRequestId()
        const screenId = this.state.sharedSavePage?.id
        if (this.state.sharedSavePage?.url === url) {
            this.setState({
                sharedSavePage: { ...this.state.sharedSavePage, requestId },
            })
        }
        this.setNativeShareSavePageLoadingState('saving')
        this.setSaveUrlRequestFailureState(null)
        this.setChildRuntimeErrorMessage(null)
        this.registerSaveUrlRequest({
            requestId,
            url,
            source: 'native-share',
            phase: 'queued',
        })
        this.nativeShareSaveStartedAt = Date.now()
        if (!shouldSkipMobileSharePageTools(url)) {
            this.startMobileContentScriptCache()
            this.setChildWebViewState(
                (state) =>
                    state ?? createInitialSharedUrlChildWebViewState(url),
            )
        }
        const signal = this.signal
        try {
            await this.background.linkSaveQueue.enqueue({ id: requestId, url })
            if (signal.aborted || this.state.sharedSavePage?.id !== screenId)
                return
            this.setState({
                sharedSavePage: this.state.sharedSavePage
                    ? { ...this.state.sharedSavePage, queued: true }
                    : null,
                nativeShareSavePageLoadingState: 'saved',
            })
        } catch (error) {
            delete this.saveUrlRequests[requestId]
            if (signal.aborted || this.state.sharedSavePage?.id !== screenId)
                return
            this.handleSaveUrlRequestFailure({
                requestId,
                url,
                errorMessage:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }
    requestFeaturebaseJwtToken = (): Promise<string | undefined> => {
        return Promise.resolve(undefined)
    }
    retryFailedSaveUrlRequest = () => {
        if (!this.state.saveUrlRequestFailureState) {
            return
        }
        void this.startNativeShareSaveRequest(
            this.state.saveUrlRequestFailureState.url,
        )
    }
    openSaveUrlTopUp = async () => {
        if (!this.state.saveUrlRequestFailureState) {
            return
        }
        const requestId = createMobileSaveUrlTopUpRequestId()
        const userId = this.globalLogic.plugins.auth.state.currentUserId
        const url = this.state.saveUrlRequestFailureState.url
        const signal = this.signal
        return this.executeTask('openSaveUrlTopUp', async () => {
            try {
                if (userId) {
                    await this.services.revenuecat.syncUser(userId)
                }
                if (signal.aborted) return
                const result =
                    await this.services.revenuecat.presentUpgradeOffer({
                        requestId,
                        source: MOBILE_SAVE_URL_TOP_UP_SOURCE,
                    })
                if (
                    result.status === 'purchased' ||
                    result.status === 'restored'
                ) {
                    await this.startNativeShareSaveRequest(url)
                } else if (result.status === 'error') {
                    throw new Error(
                        result.error ?? 'RevenueCat offer could not be opened',
                    )
                }
            } catch (error) {
                this.services.errorHandling.captureError(error, {
                    context:
                        'Failed to open RevenueCat offer from mobile save URL credit blocker',
                    errorClass: 'yellow',
                })
                throw error
            }
        })
    }
    openSaveUrlFailureSupport = () =>
        this.executeTask('openSaveUrlSupport', async () => {
            const signal = this.signal
            try {
                const jwtToken = await this.requestFeaturebaseJwtToken()
                if (signal.aborted) return
                await this.services.nativeLinking.openUrl(
                    buildFeaturebaseHelpUrl({
                        jwtToken,
                        theme: this.globalState.colorTheme,
                    }),
                )
            } catch (error) {
                if (signal.aborted) return
                this.services.errorHandling.captureError(error, {
                    context: 'Failed to open mobile save URL support link',
                    errorClass: 'yellow',
                })
                throw error
            }
        })
    openUrlInChildWebView = (
        url: string,
        options: {
            savedUrl?: string
            selectorId?: string
        } = {},
    ) => {
        this.openUrlInChildWebViewWithNativeSession(url, options)
    }
    private openUrlInChildWebViewWithNativeSession = (
        url: string,
        options: {
            savedUrl?: string
            selectorId?: string
        } = {},
    ) => {
        // Memex's own pages share the signed-in origin storage: they open in
        // the main view, never in the website view next to other sites.
        if (isSameOriginAsDashboard(url, this.mobileDashboardUrl)) {
            this.closeChildWebView()
            this.openUrlInMainWebView(url, { returnToDashboard: true })
            return
        }
        this.dashboardReturnState = createMobileDashboardReturnState({
            dashboardUrl: this.mobileDashboardUrl,
            openedUrl: url,
            returnToDashboard: true,
        })
        this.childMainFrameUrl = null
        this.childMainFrameTitle = null
        this.setState({
            childWebViewState: {
                url,
                openedUrl: url,
                savedUrl: options.savedUrl,
                selectorId: options.selectorId,
                openedAt: Date.now(),
                reloadKey: 0,
                internalNavigationRecoveryCount: 0,
                navigationState: null,
                error: null,
                isLoading: true,
                isRuntimeReady: false,
            },
            childDocumentReadyState: null,
            shouldMountChildWebView: false,
        })
        this.prepareChildRuntimeForUrl(url)
    }
    private openPendingChildWebViewWithNativeSession = (
        session?: AuthSessionPayload,
    ) => {
        if (
            !this.pendingChildWebViewOpen ||
            (!session && !this.effectiveNativeAuthSession)
        ) {
            return
        }

        const pendingOpen = this.pendingChildWebViewOpen
        this.pendingChildWebViewOpen = null
        this.openUrlInChildWebViewWithNativeSession(pendingOpen.url, {
            savedUrl: pendingOpen.savedUrl,
            selectorId: pendingOpen.selectorId,
        })
    }
    closeChildWebView = () => {
        this.setState({ sharedSavePage: null })
        console.log('[mobile-share-startup] closing child webview', {
            hasChildWebViewState: this.state.childWebViewState != null,
            savePageState: this.state.nativeShareSavePageLoadingState,
            currentWebViewUrl: this.state.currentWebViewUrl,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        this.dashboardReturnState = null
        this.pendingChildWebViewOpen = null
        this.resetChildContentScriptInjectionState()
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
            this.nativeShareSaveReturnTimeout = null
        }
        this.setState({
            childWebViewState: null,
            childDocumentReadyState: null,
            shouldMountChildWebView: false,
            nativeShareSavePageLoadingState: null,
            childRuntimeErrorMessage: null,
            saveUrlRequestFailureState: null,
        })
        console.log('[mobile-share-startup] child webview closed', {
            hasChildWebViewState: this.state.childWebViewState != null,
            savePageState: this.state.nativeShareSavePageLoadingState,
            currentWebViewUrl: this.state.currentWebViewUrl,
        })
    }
    injectMobileContentScriptIntoChildWebView = (
        url: string | null | undefined,
        documentId: string,
    ) => {
        if (!url) {
            return
        }
        if (
            !shouldInjectMobileContentScriptIntoUrl(
                url,
                this.mobileDashboardUrl,
            )
        ) {
            return
        }
        const now = Date.now()
        if (!this.state.mobileContentScriptSource) {
            if (
                now - this.lastChildContentScriptRetryAt >=
                MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS
            ) {
                this.lastChildContentScriptRetryAt = now
                void this.background.mobileContentScriptCache.refreshIfStale(
                    'manual',
                )
            }
            return
        }
        const runtimeTargetUrl = this.state.childWebViewState?.openedUrl ?? url
        const injectionKey = `${documentId}:${runtimeTargetUrl}:${this.state.mobileContentScriptSourceKey}:${this.mobileContentScriptRuntimeVersion ?? ''}`
        if (
            this.injectedChildDocumentKey === injectionKey ||
            this.failedChildContentScriptInjection === injectionKey
        ) {
            return
        }
        const previousInjectionKey = this.lastChildContentScriptInjection
        if (
            this.state.childWebViewState?.isRuntimeReady &&
            previousInjectionKey === injectionKey
        ) {
            return
        }
        const childWebView = this.childWebViewRef.current
        if (!childWebView) {
            return
        }
        const previousAttempt = this.childContentScriptInjectionAttempt
        const attempt =
            previousAttempt?.key === injectionKey
                ? previousAttempt
                : {
                      key: injectionKey,
                      count: 0,
                      firstAttemptAt: now,
                      lastAttemptAt: 0,
                      reportedStalled: false,
                  }
        if (attempt.count > 0 && previousInjectionKey === injectionKey) {
            this.childContentScriptInjectionAttempt = attempt
            return
        }
        attempt.count += 1
        attempt.lastAttemptAt = now
        this.childContentScriptInjectionAttempt = attempt
        this.lastChildContentScriptInjection = injectionKey
        this.injectedChildDocumentKey = injectionKey
        this.failedChildContentScriptInjection = null
        this.setChildRuntimeErrorMessage(null)
        const shouldCleanupExistingRuntime = attempt.reportedStalled
        console.log('[mobile-share-startup] child runtime injecting', {
            url,
            runtimeTargetUrl,
            attemptCount: attempt.count,
            shouldCleanupExistingRuntime,
            runtimeVersion: this.mobileContentScriptRuntimeVersion,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        childWebView.injectJavaScript(
            buildMobileContentScriptInjectionScript({
                mobileContentScriptSource: this.state.mobileContentScriptSource,
                runtimeVersion: this.mobileContentScriptRuntimeVersion,
                cleanupExisting: shouldCleanupExistingRuntime,
                savedUrl: this.state.childWebViewState?.savedUrl,
                hostEnvironment: this.getHostEnvironment(
                    this.currentInputs.windowDimensions,
                ),
                forceDesktopSidebarLayout: this.isNativeDesktop,
            }),
        )
    }
    openUrlInMainWebView = (
        requestedUrl: string,
        options: {
            returnToDashboard?: boolean
        } = {},
    ) => {
        // A Memex page signs in with a session in its URL fragment.
        const url = withoutAuthSessionFragment(requestedUrl)
        this.clearMainWebViewReadyFallbackTimeout()
        this.dashboardReturnState = createMobileDashboardReturnState({
            dashboardUrl: this.mobileDashboardUrl,
            openedUrl: url,
            returnToDashboard: options.returnToDashboard,
        })
        this.dashboardCanConsumeBack = false
        this.mainWebViewHasOpenOverlay = false
        this.isMainWebViewBridgeReady = false
        this.mainWebViewNativeUrl = null
        this.setMainWebViewError(null)
        this.setIsWebViewLoaded(false)
        this.setIsMainWebViewLoading(true)
        this.setCurrentWebViewUrl(url)
    }
    private handleMainWebViewReady = () => {
        this.clearMainWebViewReadyFallbackTimeout()
        this.setIsWebViewLoaded(true)
        this.setIsMainWebViewLoading(false)
        this.refreshDashboardAfterLinkSave()
    }
    handleWebViewLoadEnd = (
        event: WebViewNavigationEvent | WebViewErrorEvent,
    ) => {
        const loadedUrl = event.nativeEvent.url
        this.mainWebViewNativeUrl = loadedUrl
        const isDashboard = isMobileDashboardUrl({
            url: loadedUrl,
            dashboardUrl: this.mobileDashboardUrl,
        })
        if (!isDashboard) {
            this.dashboardCanConsumeBack = false
        }
        // A new document starts without overlays.
        this.mainWebViewHasOpenOverlay = false
        this.latestMainNavigationState = {
            type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
            url: loadedUrl,
            canGoBack: event.nativeEvent.canGoBack,
            canGoForward: event.nativeEvent.canGoForward,
        }
        this.dashboardReturnState = updateMobileDashboardReturnState({
            state: this.dashboardReturnState,
            navigationUrl: loadedUrl,
        })
        this.setIsWebViewLoaded(true)
        const isErrorEvent = 'code' in event.nativeEvent
        const shouldWaitForWebFirstPaint =
            !isErrorEvent &&
            this.state.isMainWebViewLoading &&
            isSameOriginAsDashboard(loadedUrl, this.mobileDashboardUrl)
        if (shouldWaitForWebFirstPaint) {
            if (this.mainWebViewReadyFallbackTimeout == null) {
                this.mainWebViewReadyFallbackTimeout = setTimeout(() => {
                    this.mainWebViewReadyFallbackTimeout = null
                    this.setIsMainWebViewLoading(false)
                }, MAIN_WEBVIEW_READY_FALLBACK_TIMEOUT_MS)
            }
        } else {
            this.clearMainWebViewReadyFallbackTimeout()
            this.setIsMainWebViewLoading(false)
        }
        this.refreshDashboardAfterLinkSave()
    }
    openDashboardInMainWebView = () => {
        this.openUrlInMainWebView(this.mobileDashboardUrl)
    }
    openAuthInMainWebView = () => {
        this.openUrlInMainWebView(this.mobileAuthUrl)
    }
    openAuthWebView = (
        reason?: string,
        openerSurface: MobileBrowserWebViewSurface = 'main',
    ) => {
        if (this.state.authWebViewState) {
            return
        }
        if (this.shouldSuppressAuthPromptForNativeSession(reason)) {
            return
        }
        const msSinceAcceptedSession =
            Date.now() - this.lastAuthSessionAcceptedAt
        const shouldBypassStaleAuthRequiredGuard =
            reason != null && INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason)
        if (
            msSinceAcceptedSession < 4000 &&
            !shouldBypassStaleAuthRequiredGuard
        ) {
            return
        }
        if (
            this.globalLogic.plugins.auth.state.currentAuthSession &&
            !shouldBypassStaleAuthRequiredGuard
        ) {
            return
        }
        if (shouldBypassStaleAuthRequiredGuard) {
            this.lastAuthSessionAcceptedAt = 0
            this.lastCompletedAuthWebViewSessionKey = null
            this.globalLogic.plugins.auth.setNativeAuthSession(null)
        }
        if (this.globalLogic.plugins.auth.state.hasAuthSession == null) {
            this.pendingAuthRequired = {
                reason,
                openerSurface,
            }
            return
        }
        this.lastCompletedAuthWebViewSessionKey = null
        this.setAuthWebViewState({
            url: this.mobileAuthUrl,
            openerSurface,
            reason,
        })
    }
    requestAuthFromWebViewSurface = (
        reason: string | undefined,
        openerSurface: MobileBrowserWebViewSurface,
    ) => {
        // No web view gets the native session: a Memex page signs in with
        // its own origin's session, so a known session only closes the prompt.
        if (this.shouldSuppressAuthPromptForNativeSession(reason)) {
            if (this.nativeAuthSession) {
                this.lastAuthSessionAcceptedAt = Date.now()
                this.setAuthWebViewState(null)
            }
            return
        }
        const isInvalidRuntimeAuthSession =
            reason != null && INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason)
        if (!isInvalidRuntimeAuthSession && this.effectiveNativeAuthSession) {
            this.lastAuthSessionAcceptedAt = Date.now()
            this.setAuthWebViewState(null)
            return
        }
        this.openAuthWebView(reason, openerSurface)
    }
    ensureDashboardInMainWebView = () => {
        if (
            this.state.currentWebViewUrl &&
            isMobileDashboardUrl({
                url: this.state.currentWebViewUrl,
                dashboardUrl: this.mobileDashboardUrl,
            })
        ) {
            this.refreshDashboardAfterLinkSave()
            return
        }
        // Opening a fresh dashboard already fetches the latest saved links.
        this.pendingDashboardRefreshAfterLinkSave = false
        this.openDashboardInMainWebView()
    }
    private refreshDashboardAfterLinkSave = () => {
        const webView = this.webViewRef.current
        if (
            !this.pendingDashboardRefreshAfterLinkSave ||
            this.state.sharedSavePage != null ||
            this.state.childWebViewState != null ||
            !this.isMainWebViewOnDashboard() ||
            !this.state.isWebViewLoaded ||
            !webView
        ) {
            return
        }
        // Coalesce saves that finish while the dashboard is already reloading.
        this.pendingDashboardRefreshAfterLinkSave = false
        this.dashboardCanConsumeBack = false
        this.mainWebViewHasOpenOverlay = false
        this.isMainWebViewBridgeReady = false
        this.setIsWebViewLoaded(false)
        this.setIsMainWebViewLoading(true)
        webView.reload()
    }
    isMainWebViewOnDashboard = () => {
        return (
            this.state.currentWebViewUrl != null &&
            isMobileDashboardUrl({
                url: this.state.currentWebViewUrl,
                dashboardUrl: this.mobileDashboardUrl,
            })
        )
    }
    returnToDashboardFromSaveFailure = () => {
        this.setSaveUrlRequestFailureState(null)
        this.closeChildWebView()
        this.ensureDashboardInMainWebView()
    }
    returnToDashboardFromSaveOverlay = () => {
        this.setState({ sharedSavePage: null })
        console.log('[mobile-share-startup] save overlay go back pressed', {
            savePageState: this.state.nativeShareSavePageLoadingState,
            hasSaveFailure: this.state.saveUrlRequestFailureState != null,
            hasChildWebViewState: this.state.childWebViewState != null,
            currentWebViewUrl: this.state.currentWebViewUrl,
            dashboardUrl: this.mobileDashboardUrl,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
            this.nativeShareSaveReturnTimeout = null
        }
        this.dashboardReturnState = null
        this.pendingChildWebViewOpen = null
        this.resetChildContentScriptInjectionState()
        this.setState({
            childWebViewState: null,
            nativeShareSavePageLoadingState: null,
            childRuntimeErrorMessage: null,
            saveUrlRequestFailureState: null,
            mainWebViewError: null,
        })
        this.pendingDashboardRefreshAfterLinkSave = true
        this.ensureDashboardInMainWebView()
    }
    private async refreshNativeSaveSession(previous: AuthSessionPayload) {
        const apiUrl = this.nativeApiUrl
        const userId = getJwtSubject(previous.accessToken)
        const refreshed =
            await this.services.nativeOAuth.refreshAuthSession(previous)
        const current = this.effectiveNativeAuthSession
        if (
            !current ||
            !userId ||
            getJwtSubject(current.accessToken) !== userId ||
            this.nativeApiUrl !== apiUrl
        ) {
            throw new Error('Your sign-in changed. Try the action again.')
        }
        if (current !== previous) return current
        if (
            getJwtSubject(refreshed.accessToken) !== userId ||
            !doesAuthSessionMatchApiUrl(refreshed, apiUrl)
        ) {
            throw new Error('Your sign-in changed. Try the action again.')
        }
        this.globalLogic.plugins.auth.setNativeAuthSession(refreshed)
        return refreshed
    }
    getSavedPageContext = async (): Promise<SavedPageContext> => {
        let authSession = this.effectiveNativeAuthSession
        const userId = this.globalLogic.plugins.auth.state.currentUserId
        if (!authSession || !userId)
            throw new Error('Sign in to edit your saved link.')
        if (shouldRefreshNativeAuthSessionBeforeSave(authSession)) {
            authSession = await this.refreshNativeSaveSession(authSession)
        }
        return {
            authSession,
            userId,
            apiUrl: this.nativeApiUrl,
            functionsUrl: this.nativeFunctionsUrl,
            publishableKey: this.nativePublishableKey,
        }
    }
    openSavedPageReader = () => {
        if (
            !this.state.sharedSavePage ||
            !this.state.sharedSavePage.processingRequestId ||
            this.state.childWebViewState?.isRuntimeReady !== true ||
            this.state.nativeShareSavePageLoadingState !== 'saved' ||
            this.state.childRuntimeErrorMessage
        )
            return
        this.setState({
            sharedSavePage: null,
            nativeShareSavePageLoadingState: null,
        })
    }
    canAnnotateSharedPage(state: Readonly<WelcomeScreenState>) {
        return (
            state.sharedSavePage != null &&
            !shouldSkipMobileSharePageTools(state.sharedSavePage.url)
        )
    }
    handleChildBackNavigationRequest = (): boolean => {
        if (!this.state.childWebViewState) {
            return false
        }
        if (
            this.state.childWebViewState.openedWithoutDashboard ||
            (this.state.childWebViewState.savedUrl &&
                !this.isMainWebViewOnDashboard())
        ) {
            this.closeChildWebView()
            this.ensureDashboardInMainWebView()
            return true
        }
        const action = resolveMobileBackAction({
            returnState: this.dashboardReturnState,
            navigationState: this.state.childWebViewState.navigationState,
            dashboardUrl: this.mobileDashboardUrl,
        })
        if (action === 'go-back') {
            this.childWebViewRef.current?.goBack()
            return true
        }
        this.closeChildWebView()
        this.ensureDashboardInMainWebView()
        return true
    }
    handleSavePageReturnToSourceApp = () => {
        console.log('[mobile-share-startup] returning from native share save', {
            platform: this.services.nativeRuntime.platform,
            savePageState: this.state.nativeShareSavePageLoadingState,
            hasChildWebViewState: this.state.childWebViewState != null,
            currentWebViewUrl: this.state.currentWebViewUrl,
            globalHasAuthSession:
                this.globalLogic.plugins.auth.state.hasAuthSession,
            hasNativeAuthSession: this.nativeAuthSession != null,
            hasEffectiveNativeAuthSession:
                this.effectiveNativeAuthSession != null,
        })
        if (this.nativeShareSaveReturnTimeout) {
            clearTimeout(this.nativeShareSaveReturnTimeout)
            this.nativeShareSaveReturnTimeout = null
        }
        this.returnToDashboardFromSaveOverlay()
    }
    handleMobileBackNavigationRequest = (
        options: { consumeUnhandled?: boolean } = {},
    ): boolean => {
        if (this.handleChildBackNavigationRequest()) {
            return true
        }
        const action = resolveMobileBackAction({
            returnState: this.dashboardReturnState,
            navigationState: this.latestMainNavigationState,
            dashboardUrl: this.mobileDashboardUrl,
            dashboardCanConsumeBack: this.dashboardCanConsumeBack,
        })
        if (action === 'dashboard') {
            this.dispatchBrowserBridgeMessageToWebView('main', {
                type: MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
            })
            return true
        }
        if (action === 'go-back') {
            this.webViewRef.current?.goBack()
            return true
        }
        if (action === 'open-dashboard') {
            this.ensureDashboardInMainWebView()
            return true
        }
        return options.consumeUnhandled !== false
    }
    updateMobileActionSidebarVisibility = (isVisible: boolean) => {
        this.setMobileActionSidebarVisible(isVisible)
        this.background.welcome
            .setMobileActionSidebarVisibility(isVisible)
            .catch((error) => {
                this.services.errorHandling.captureError(error, {
                    context: 'Failed to save mobile action sidebar visibility',
                    errorClass: 'yellow',
                })
            })
    }
    handleImageFullscreenRequest = (
        message: MobileImageFullscreenRequestMessage,
    ) => {
        this.setImageFullscreenState({
            url: message.url,
            altText: message.altText,
        })
    }
    /**
     * Whether a main web view message comes from a Memex page: the sending
     * frame and the top-level page, as native events report it, are on the
     * instance origin. The main view also shows other sites.
     */
    private isTrustedMainWebViewMessage(event: WebViewMessageEvent): boolean {
        const topLevelUrl =
            this.mainWebViewNativeUrl ?? this.state.currentWebViewUrl
        return (
            topLevelUrl != null &&
            isSameOriginAsDashboard(
                event.nativeEvent.url,
                this.mobileDashboardUrl,
            ) &&
            isSameOriginAsDashboard(topLevelUrl, this.mobileDashboardUrl)
        )
    }
    /** Like the main view: the auth modal's frame and top-level page on the instance origin. */
    private isTrustedAuthWebViewMessage(event: WebViewMessageEvent): boolean {
        const topLevelUrl =
            this.authWebViewNavigationUrl ?? this.state.authWebViewState?.url
        return (
            topLevelUrl != null &&
            isSameOriginAsDashboard(
                event.nativeEvent.url,
                this.mobileAuthUrl,
            ) &&
            isSameOriginAsDashboard(topLevelUrl, this.mobileAuthUrl)
        )
    }
    /** Memex pages open only web links outside the app. */
    private openExternalHttpUrl(url: string) {
        if (!isHttpUrl(url)) {
            return
        }
        void this.services.nativeLinking.openUrl(url)
    }
    /** A session report from a Memex page in the main or sidebar view. */
    private handleTrustedAuthSessionSync(
        message: Extract<
            MobileWebViewBridgeMessage,
            { type: typeof MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE }
        >,
    ) {
        this.setHasResolvedInitialAuthState(true)
        if (
            !message.session &&
            this.shouldIgnoreStaleEmptyAuthSessionSync(message.reason)
        ) {
            return
        }
        this.globalLogic.plugins.auth.setNativeAuthSession(message.session)
        if (message.session) {
            this.completeAuthWebViewSignIn(message.session)
            this.openPendingChildWebViewWithNativeSession(message.session)
        }
    }
    handleWebViewMessage = (event: WebViewMessageEvent) => {
        if (!this.isTrustedMainWebViewMessage(event)) {
            return
        }
        const message = parseMobileWebViewBridgeMessage(event.nativeEvent.data)
        if (!message) {
            return
        }
        if (message.type === MOBILE_WEBVIEW_READY_MESSAGE_TYPE) {
            this.handleMainWebViewReady()
            return
        }
        if (message.type === MOBILE_OAUTH_RESUME_MESSAGE_TYPE) {
            // The sender's origin is checked above; Android reports only
            // that, so the auth page's path and query come from native
            // navigation.
            const mainWebViewUrl =
                this.mainWebViewNativeUrl ?? this.state.currentWebViewUrl
            if (mainWebViewUrl) {
                void this.resumeNativeOAuth(mainWebViewUrl)
            }
            return
        }
        if (message.type === MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE) {
            console.warn('[mobile-hotkey-diagnostic]', message)
            return
        }
        if (message.type === MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE) {
            this.services.nativeInteraction.vibrate(message.pattern)
            return
        }
        if (message.type === MOBILE_OAUTH_REQUEST_MESSAGE_TYPE) {
            void this.runNativeOAuth(message, 'main')
            return
        }
        if (message.type === MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE) {
            if (
                this.isInstanceSelectionRequestAllowed(
                    event.nativeEvent.url,
                    this.latestMainNavigationState?.url ??
                        this.state.currentWebViewUrl,
                )
            ) {
                void this.runInstanceSelection(message, 'main')
            }
            return
        }
        if (message.type === MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE) {
            this.setHasResolvedInitialAuthState(true)
            void this.globalLogic.plugins.auth.setWebAuthState({
                hasAuthSession: message.hasAuthSession,
                userId: message.userId ?? null,
                remainingUsageBalanceMicros:
                    message.remainingUsageBalanceMicros ?? null,
            })
            return
        }
        if (message.type === MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
            this.handleTrustedAuthSessionSync(message)
            return
        }
        if (message.type === MOBILE_AUTH_REQUIRED_MESSAGE_TYPE) {
            this.requestAuthFromWebViewSurface(message.reason, 'main')
            return
        }
        if (message.type === MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeUpgrade({
                requestId: message.requestId,
                source: message.source,
            })
            return
        }
        if (message.type === MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeRestorePurchase({
                requestId: message.requestId,
                source: message.source,
            })
            return
        }
        if (message.type === MOBILE_SHARE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeShare({
                requestId: message.requestId,
                source: message.source,
                title: message.title,
                text: message.text,
                url: message.url,
            })
            return
        }
        if (message.type === MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE) {
            this.handleImageFullscreenRequest(message)
            return
        }
        if (message.type === MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE) {
            this.mainWebViewHasOpenOverlay = message.hasOpenOverlay
            return
        }
        if (message.type === MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE) {
            const currentMainWebViewUrl =
                this.latestMainNavigationState?.url ??
                this.state.currentWebViewUrl
            if (
                currentMainWebViewUrl != null &&
                isMobileDashboardUrl({
                    url: currentMainWebViewUrl,
                    dashboardUrl: this.mobileDashboardUrl,
                })
            ) {
                this.dashboardCanConsumeBack = message.canConsumeBack
            }
            return
        }
        if (message.type === MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE) {
            if (message.command === 'back') {
                if (
                    !this.handleMobileBackNavigationRequest({
                        consumeUnhandled: false,
                    })
                ) {
                    this.webViewRef.current?.goBack()
                }
            } else {
                this.webViewRef.current?.goForward()
            }
            return
        }
        if (
            message.type ===
            MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE
        ) {
            if (message.reason === 'user-preference') {
                this.updateMobileActionSidebarVisibility(message.isVisible)
            }
            return
        }
        if (message.type === MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE) {
            if (
                !isMobileDashboardUrl({
                    url: message.url,
                    dashboardUrl: this.mobileDashboardUrl,
                })
            ) {
                this.dashboardCanConsumeBack = false
            }
            this.latestMainNavigationState = message
            this.dashboardReturnState = updateMobileDashboardReturnState({
                state: this.dashboardReturnState,
                navigationUrl: message.url,
            })
            return
        }
        if (message.type === MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE) {
            this.openExternalHttpUrl(message.url)
            return
        }
        if (message.type === MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE) {
            const currentMainWebViewUrl =
                this.latestMainNavigationState?.url ??
                this.state.currentWebViewUrl
            const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
                url: message.url,
                dashboardUrl: this.mobileDashboardUrl,
            })
            if (viewerDestinationUrl) {
                this.openUrlInMainWebView(viewerDestinationUrl, {
                    returnToDashboard: true,
                })
                return
            }
            if (
                message.returnToDashboard === true ||
                (currentMainWebViewUrl != null &&
                    isMobileDashboardUrl({
                        url: currentMainWebViewUrl,
                        dashboardUrl: this.mobileDashboardUrl,
                    }))
            ) {
                if (isYouTubeUrl(message.url)) {
                    this.updateMobileActionSidebarVisibility(true)
                }
                this.openUrlInChildWebView(message.url, {
                    savedUrl: message.savedUrl,
                    selectorId: message.selectorId,
                })
                return
            }
            this.openUrlInMainWebView(message.url, {
                returnToDashboard:
                    message.returnToDashboard ??
                    (currentMainWebViewUrl != null &&
                        isMobileDashboardUrl({
                            url: currentMainWebViewUrl,
                            dashboardUrl: this.mobileDashboardUrl,
                        })),
            })
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE) {
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE) {
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE) {
            if (isMobileShellColorThemeChangedEvent(message.event)) {
                this.globalLogic.setColorThemeFromWebRuntime(
                    message.event.args[0].colorTheme,
                    message.event.args[0].colorThemePreference,
                )
                return
            }
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE) {
            this.isMainWebViewBridgeReady = true
            const latestNavigationState = this.latestMainNavigationState
            if (latestNavigationState) {
                this.dispatchBrowserBridgeMessageToWebView(
                    'main',
                    latestNavigationState,
                )
            }
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE) {
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE) {
            this.services.errorHandling.captureError(new Error(message.error), {
                context: 'main-webview:sidebar-runtime-boot',
                errorClass: 'yellow',
            })
            return
        }
    }
    handleAuthWebViewMessage = (event: WebViewMessageEvent) => {
        if (!this.isTrustedAuthWebViewMessage(event)) {
            return
        }
        const message = parseMobileWebViewBridgeMessage(event.nativeEvent.data)
        if (!message) {
            return
        }
        if (message.type === MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE) {
            this.services.nativeInteraction.vibrate(message.pattern)
            return
        }
        if (message.type === MOBILE_OAUTH_REQUEST_MESSAGE_TYPE) {
            void this.runNativeOAuth(message, 'auth')
            return
        }
        if (message.type === MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE) {
            if (
                this.isInstanceSelectionRequestAllowed(
                    event.nativeEvent.url,
                    this.authWebViewNavigationUrl ??
                        this.state.authWebViewState?.url,
                )
            ) {
                void this.runInstanceSelection(message, 'auth')
            }
            return
        }
        if (message.type === MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE) {
            void this.globalLogic.plugins.auth.setWebAuthState({
                hasAuthSession: message.hasAuthSession,
                userId: message.userId ?? null,
                remainingUsageBalanceMicros:
                    message.remainingUsageBalanceMicros ?? null,
            })
            return
        }
        if (message.type === MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
            this.globalLogic.plugins.auth.setNativeAuthSession(message.session)
            if (message.session) {
                this.completeAuthWebViewSignIn(message.session)
                this.openPendingChildWebViewWithNativeSession(message.session)
            }
            return
        }
        if (message.type === MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeUpgrade(
                {
                    requestId: message.requestId,
                    source: message.source,
                },
                'auth',
            )
            return
        }
        if (message.type === MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeRestorePurchase(
                {
                    requestId: message.requestId,
                    source: message.source,
                },
                'auth',
            )
            return
        }
        if (message.type === MOBILE_SHARE_REQUEST_MESSAGE_TYPE) {
            void this.runNativeShare(
                {
                    requestId: message.requestId,
                    source: message.source,
                    title: message.title,
                    text: message.text,
                    url: message.url,
                },
                'auth',
            )
            return
        }
        if (message.type === MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE) {
            if (message.command === 'back') {
                this.authWebViewRef.current?.goBack()
            } else {
                this.authWebViewRef.current?.goForward()
            }
            return
        }
        if (message.type === MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE) {
            this.openExternalHttpUrl(message.url)
            return
        }
        if (message.type === MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE) {
            this.handleImageFullscreenRequest(message)
            return
        }
        if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE) {
            this.services.errorHandling.captureError(new Error(message.error), {
                context: 'auth-webview:sidebar-runtime-boot',
                errorClass: 'yellow',
            })
        }
    }
    handleNavigationStateChange = (navigationState: WebViewNavigation) => {
        this.mainWebViewNativeUrl = navigationState.url
        const message: MobileBrowserNavigationStateMessage = {
            type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
            url: navigationState.url,
            canGoBack: navigationState.canGoBack,
            canGoForward: navigationState.canGoForward,
        }
        if (
            !isMobileDashboardUrl({
                url: navigationState.url,
                dashboardUrl: this.mobileDashboardUrl,
            })
        ) {
            this.dashboardCanConsumeBack = false
        }
        this.latestMainNavigationState = message
        this.dashboardReturnState = updateMobileDashboardReturnState({
            state: this.dashboardReturnState,
            navigationUrl: navigationState.url,
        })
    }
    handleOpenWindow = (event: WebViewOpenWindowEvent) => {
        const targetUrl = event.nativeEvent.targetUrl
        if (!targetUrl) {
            return
        }
        if (shouldBlockMobileWebViewExternalAppNavigation(targetUrl)) {
            return
        }
        if (this.isMainWebViewOnAuthRoute()) {
            this.handleAuthWebViewOpenWindow(event)
            return
        }
        if (shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
            const currentMainWebViewUrl =
                this.latestMainNavigationState?.url ??
                this.state.currentWebViewUrl
            const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
                url: targetUrl,
                dashboardUrl: this.mobileDashboardUrl,
            })
            if (viewerDestinationUrl) {
                this.openUrlInMainWebView(viewerDestinationUrl, {
                    returnToDashboard: true,
                })
                return
            }
            if (
                currentMainWebViewUrl != null &&
                isMobileDashboardUrl({
                    url: currentMainWebViewUrl,
                    dashboardUrl: this.mobileDashboardUrl,
                })
            ) {
                this.openUrlInChildWebView(targetUrl)
                return
            }
            this.openUrlInMainWebView(targetUrl)
            return
        }
    }
    handleAuthWebViewOpenWindow = (event: WebViewOpenWindowEvent) => {
        const targetUrl = event.nativeEvent.targetUrl
        if (!targetUrl || !isHttpUrl(targetUrl)) {
            return
        }
        void this.services.nativeLinking.openUrl(targetUrl)
    }
    handleAuthWebViewNavigationStateChange = (
        navigationState: WebViewNavigation,
    ) => {
        this.authWebViewNavigationUrl = navigationState.url
    }
    /** At most `CHILD_ERROR_REPORTS_PER_MINUTE` website view reports per minute. */
    private allowChildErrorReport(): boolean {
        const now = Date.now()
        this.childErrorReportTimes = this.childErrorReportTimes.filter(
            (time) => now - time < 60_000,
        )
        if (
            this.childErrorReportTimes.length >= CHILD_ERROR_REPORTS_PER_MINUTE
        ) {
            return false
        }
        this.childErrorReportTimes.push(now)
        return true
    }
    private reportWebViewRuntimeError(
        message: MobileContentScriptErrorReportMessage,
        surface: 'child' | 'sidebar',
    ): void {
        const context = `${surface === 'child' ? 'child-webview' : 'sidebar-view'}:sidebar-runtime${message.context ? `:${message.context}` : ''}`
        if (message.kind === 'message') {
            this.services.errorHandling.captureMessage(message.message, {
                context,
            })
            return
        }
        const error = new Error(message.message)
        if (message.name) {
            error.name = message.name
        }
        if (message.stack) {
            error.stack = message.stack
        }
        // Any website writes the website view's reports: never a red alert.
        const errorClass =
            surface === 'child' && message.errorClass === 'red'
                ? 'yellow'
                : (message.errorClass ?? 'yellow')
        this.services.errorHandling.captureError(error, {
            context,
            errorClass,
        })
    }
    /** The website view's main-frame URL, from native events only. */
    private get childPageUrl(): string | null {
        return (
            this.childMainFrameUrl ?? this.state.childWebViewState?.url ?? null
        )
    }
    /**
     * Android delivers messages from every frame, ad iframes included, and
     * reports the sender's origin. Only the main frame's origin is accepted.
     * iOS delivers main-frame messages only.
     */
    private isChildMessageFromMainFrame(event: WebViewMessageEvent): boolean {
        if (this.services.nativeRuntime.platform !== 'android') {
            return true
        }
        const pageUrl = this.childPageUrl
        if (!pageUrl) {
            return false
        }
        try {
            const senderOrigin = new URL(event.nativeEvent.url).origin
            return (
                senderOrigin !== 'null' &&
                senderOrigin === new URL(pageUrl).origin
            )
        } catch {
            return false
        }
    }
    /**
     * The app's own document-start script says a document started. Its URL
     * comes from native navigation, never from the page.
     */
    private handleChildDocumentStarted(
        message: MobileWebViewDocumentStartedMessage,
    ) {
        const childWebViewState = this.state.childWebViewState
        const url = this.childPageUrl
        if (
            !childWebViewState ||
            !url ||
            !shouldOpenUrlInMobileWebViewBrowser(url)
        ) {
            return
        }
        const shouldWaitForChildRuntime =
            shouldInjectMobileContentScriptIntoUrl(url, this.mobileDashboardUrl)
        this.setState({
            childDocumentReadyState: {
                type: MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
                url,
                documentId: message.documentId,
            },
            childWebViewState: shouldWaitForChildRuntime
                ? childWebViewState
                : {
                      ...childWebViewState,
                      isRuntimeReady: true,
                  },
        })
    }
    /**
     * The website view runs any site's scripts next to the page helper, so
     * the app takes only the page helper's message types from it, relays RPC
     * to the sidebar view and keeps every privileged message for Memex pages.
     */
    handleChildWebViewMessage = (event: WebViewMessageEvent) => {
        const data = event.nativeEvent.data
        if (
            !this.state.childWebViewState ||
            data.length > MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH
        ) {
            return
        }
        const message = parseMobileWebViewBridgeMessage(data)
        if (!message) {
            return
        }
        // Not filtered by origin: on Android the new document can announce
        // itself before its load start reports the new origin.
        if (message.type === MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE) {
            this.handleChildDocumentStarted(message)
            return
        }
        if (
            !isAllowedPageHelperMessage(message) ||
            !this.isChildMessageFromMainFrame(event)
        ) {
            return
        }
        switch (message.type) {
            case MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
            case MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
            case MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
                // Bound to the document that sent it, whatever the page says.
                this.sendToSidebarView(
                    {
                        ...message,
                        [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]:
                            this.childDocumentKey,
                    },
                    data.length,
                )
                return
            case MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE:
                this.sendToSidebarView(
                    {
                        type: MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
                        action: message.action,
                        selectorId: message.selectorId,
                        triggerViewportY: message.triggerViewportY,
                    },
                    data.length,
                )
                // A sidebar view that is still loading opens its panel itself
                // once it runs the command; until then the page stays usable.
                if (
                    this.isSidebarViewReady &&
                    this.state.sidebarPanel.layout != null
                ) {
                    this.setState({
                        sidebarPanel: {
                            ...this.state.sidebarPanel,
                            isOpen: true,
                        },
                    })
                }
                return
            case MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE:
                this.injectSidebarChunksIntoChildWebView(message)
                return
            case MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE:
                if (message.command === 'back') {
                    this.handleChildBackNavigationRequest()
                } else {
                    this.childWebViewRef.current?.goForward()
                }
                return
            case MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE:
                this.childWebViewHasOpenOverlay = message.hasOpenOverlay
                return
            case MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
                if (this.allowChildErrorReport()) {
                    this.reportWebViewRuntimeError(message, 'child')
                }
                return
            case MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE:
                this.handleChildRuntimeUiReady()
                return
            case MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE:
                this.handleChildRuntimeBridgeReady()
                return
            case MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
                this.handleChildRuntimeBridgeError(message.error)
                return
        }
    }
    private handleChildRuntimeUiReady() {
        if (
            !this.state.childWebViewState ||
            this.failedChildContentScriptInjection != null
        ) {
            return
        }
        this.childContentScriptInjectionAttempt = null
        console.log('[mobile-share-startup] child runtime ui ready', {
            childUrl: this.state.childWebViewState?.url,
            childNavigationUrl:
                this.state.childWebViewState?.navigationState?.url,
            savePageState: this.state.nativeShareSavePageLoadingState,
        })
        this.setChildRuntimeErrorMessage(null)
        this.setChildWebViewState((state) =>
            state
                ? {
                      ...state,
                      isRuntimeReady: true,
                  }
                : state,
        )
        if (this.state.nativeShareSavePageLoadingState === 'saved') {
            this.scheduleNativeShareSaveReturn()
        }
    }
    private handleChildRuntimeBridgeReady() {
        this.childPageHelperReadyDocumentKey = this.childDocumentKey
        this.sendPageHelperReadyToSidebarView()
        console.log('[mobile-share-startup] child runtime bridge ready', {
            childUrl: this.state.childWebViewState?.url,
            childNavigationUrl:
                this.state.childWebViewState?.navigationState?.url,
            hasInjection: this.lastChildContentScriptInjection != null,
        })
        if (!this.lastChildContentScriptInjection) {
            return
        }
        const latestNavigationState =
            this.state.childWebViewState?.navigationState ??
            (this.dashboardReturnState
                ? {
                      type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
                      url: this.dashboardReturnState.currentUrl,
                      canGoBack: false,
                      canGoForward: false,
                  }
                : null)
        if (latestNavigationState) {
            this.dispatchBrowserBridgeMessageToWebView(
                'child',
                this.buildChildNavigationStateForContentScript(
                    latestNavigationState,
                ),
            )
        }
        const selectorId = this.state.childWebViewState?.selectorId
        if (selectorId) {
            this.dispatchBrowserBridgeMessageToWebView(
                'child',
                createMobileSelectorScrollRequestMessage(selectorId),
            )
            this.setChildWebViewState((state) =>
                state && state.selectorId === selectorId
                    ? {
                          ...state,
                          selectorId: undefined,
                      }
                    : state,
            )
        }
    }
    private handleChildRuntimeBridgeError(errorMessage: string) {
        // UI mount messages can arrive after a failed boot. Neither proves
        // recovery, and reinjecting the same runtime repeats it.
        this.failedChildContentScriptInjection =
            this.lastChildContentScriptInjection ??
            this.failedChildContentScriptInjection
        const currentAttempt = this.childContentScriptInjectionAttempt
        if (currentAttempt) {
            currentAttempt.reportedStalled = true
            currentAttempt.lastAttemptAt = Date.now()
        }
        this.setChildWebViewState((state) =>
            state
                ? {
                      ...state,
                      isRuntimeReady: false,
                  }
                : state,
        )
        if (this.allowChildErrorReport()) {
            this.services.errorHandling.captureError(new Error(errorMessage), {
                context: 'child-webview:sidebar-runtime-boot',
                errorClass: 'yellow',
            })
        }
        if (this.state.nativeShareSavePageLoadingState === 'saved') {
            this.failSavedChildRuntime(
                `Saved, but the page tools failed to load: ${errorMessage}`,
            )
        }
    }
    recoverChildWebViewFromInternalXNavigation = () => {
        this.resetChildContentScriptInjectionState()
        const state = this.state.childWebViewState
        if (!state || !isXTwitterUrl(state.openedUrl)) {
            return
        }
        this.setState({
            childDocumentReadyState: null,
            childWebViewState:
                state.internalNavigationRecoveryCount >= 2
                    ? {
                          ...state,
                          isLoading: false,
                      }
                    : {
                          ...state,
                          url: state.openedUrl,
                          reloadKey: state.reloadKey + 1,
                          internalNavigationRecoveryCount:
                              state.internalNavigationRecoveryCount + 1,
                          navigationState: null,
                          error: null,
                          isLoading: true,
                          isRuntimeReady: false,
                          // A new web view mounts: the loader covers it again.
                          isPageRevealed: false,
                      },
        })
    }
    handleChildNavigationStateChange = (navigationState: WebViewNavigation) => {
        if (
            isInternalWebViewUrl(navigationState.url) &&
            isXTwitterUrl(this.state.childWebViewState?.openedUrl)
        ) {
            this.recoverChildWebViewFromInternalXNavigation()
            return
        }
        this.childMainFrameUrl = navigationState.url
        this.childMainFrameTitle = navigationState.title || null
        const message: MobileBrowserNavigationStateMessage = {
            type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
            url: navigationState.url,
            canGoBack: navigationState.canGoBack,
            canGoForward: navigationState.canGoForward,
        }
        const pendingSaveResolution = resolvePendingSaveUrlForNavigation(
            this.state.childWebViewState,
            navigationState.url,
        )
        if (
            isMobileDashboardUrl({
                url: navigationState.url,
                dashboardUrl: this.mobileDashboardUrl,
            })
        ) {
            this.closeChildWebView()
            return
        }
        this.dashboardReturnState = updateMobileDashboardReturnState({
            state: this.dashboardReturnState,
            navigationUrl: navigationState.url,
        })
        this.dispatchBrowserBridgeMessageToWebView(
            'child',
            this.buildChildNavigationStateForContentScript(message),
        )
        this.setChildWebViewState((state) => {
            const resolvedState =
                state === this.state.childWebViewState
                    ? pendingSaveResolution.state
                    : resolvePendingSaveUrlForNavigation(
                          state,
                          navigationState.url,
                      ).state
            return resolvedState
                ? {
                      ...resolvedState,
                      navigationState: message,
                  }
                : resolvedState
        })
        if (pendingSaveResolution.saveUrl) {
            this.setPendingSharedSaveUrl(pendingSaveResolution.saveUrl)
        }
    }
    handleChildWebViewLoadStart = (event: WebViewNavigationEvent) => {
        if (
            isInternalWebViewUrl(event.nativeEvent.url) &&
            isXTwitterUrl(this.state.childWebViewState?.openedUrl)
        ) {
            this.recoverChildWebViewFromInternalXNavigation()
            return
        }
        this.resetChildContentScriptInjectionState()
        // A new main-frame document: the sidebar view drops its page scope,
        // and messages the previous document left in the queue go with it.
        this.childMainFrameUrl = event.nativeEvent.url
        this.childMainFrameTitle = null
        this.childDocumentKey = createMobileDocumentKey()
        this.childPageHelperReadyDocumentKey = null
        this.clearPendingSidebarMessages()
        // Keeps `childDocumentReadyState`: on Android the new document can
        // announce itself before this event, and its runtime injection must
        // still happen. The injection key skips a document that got it.
        this.setState({
            childWebViewState: this.state.childWebViewState
                ? {
                      ...this.state.childWebViewState,
                      error: null,
                      isLoading: true,
                      isRuntimeReady: false,
                  }
                : null,
        })
    }
    handleChildWebViewLoadEnd = (
        event: WebViewNavigationEvent | WebViewErrorEvent,
    ) => {
        const loadedUrl = event.nativeEvent.url
        if (
            isInternalWebViewUrl(loadedUrl) &&
            isXTwitterUrl(this.state.childWebViewState?.openedUrl)
        ) {
            this.recoverChildWebViewFromInternalXNavigation()
            return
        }
        this.childMainFrameUrl = loadedUrl
        this.childMainFrameTitle = event.nativeEvent.title || null
        const message: MobileBrowserNavigationStateMessage = {
            type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
            url: loadedUrl,
            canGoBack: event.nativeEvent.canGoBack,
            canGoForward: event.nativeEvent.canGoForward,
        }
        const pendingSaveResolution = resolvePendingSaveUrlForNavigation(
            this.state.childWebViewState,
            loadedUrl,
        )
        const shouldWaitForChildRuntime =
            shouldInjectMobileContentScriptIntoUrl(
                loadedUrl,
                this.mobileDashboardUrl,
            )
        this.dashboardReturnState = updateMobileDashboardReturnState({
            state: this.dashboardReturnState,
            navigationUrl: loadedUrl,
        })
        if (
            this.state.nativeShareSavePageLoadingState !== 'saving' &&
            this.state.nativeShareSavePageLoadingState !== 'saved'
        ) {
            this.setNativeShareSavePageLoadingState(null)
        }
        this.setSaveUrlSentPillState((state) => {
            if (
                state &&
                this.state.childWebViewState?.openedUrl === state.url
            ) {
                this.scheduleSaveUrlSentPillDismiss(state.id)
            }
            return state
        })
        this.removeChildWebViewLoadingOverlay()
        this.dispatchBrowserBridgeMessageToWebView(
            'child',
            this.buildChildNavigationStateForContentScript(message),
        )
        const applyLoadedNavigationState = (
            state: ChildWebViewState | null,
        ): ChildWebViewState | null =>
            state
                ? {
                      ...state,
                      navigationState: message,
                      isLoading: false,
                      isRuntimeReady:
                          state.isRuntimeReady || !shouldWaitForChildRuntime,
                  }
                : state
        this.setChildWebViewState((state) => {
            const resolvedState =
                state === this.state.childWebViewState
                    ? pendingSaveResolution.state
                    : resolvePendingSaveUrlForNavigation(state, loadedUrl).state
            return applyLoadedNavigationState(resolvedState)
        })
        if (pendingSaveResolution.saveUrl) {
            this.setPendingSharedSaveUrl(pendingSaveResolution.saveUrl)
        }
    }
    captureMobileWebViewError = (context: string, error: unknown) => {
        this.services.errorHandling.captureError(error, {
            context,
            errorClass: 'yellow',
        })
    }
    handleChildWebViewError = (event: WebViewErrorEvent) => {
        this.captureMobileWebViewError(
            `child-webview:error:${event.nativeEvent.code}`,
            new Error('Child WebView error'),
        )
        this.setChildWebViewState((state) =>
            state
                ? {
                      ...state,
                      error: {
                          url: event.nativeEvent.url || state.url,
                          description:
                              event.nativeEvent.description ||
                              'This site did not load.',
                      },
                      isLoading: false,
                  }
                : state,
        )
    }
    handleChildWebViewHttpError = (event: WebViewHttpErrorEvent) => {
        this.captureMobileWebViewError(
            `child-webview:http-error:${event.nativeEvent.statusCode}`,
            new Error('Child WebView HTTP error'),
        )
        this.setChildWebViewState((state) =>
            state
                ? {
                      ...state,
                      error: {
                          url: event.nativeEvent.url || state.url,
                          description: `This site returned HTTP ${event.nativeEvent.statusCode}.`,
                      },
                      isLoading: false,
                  }
                : state,
        )
    }
    handleMainWebViewError = (event: WebViewErrorEvent) => {
        this.captureMobileWebViewError(
            `main-webview:error:${event.nativeEvent.code}`,
            new Error('Main WebView error'),
        )
        this.handleMainWebViewStartupFailure(
            {
                url:
                    event.nativeEvent.url || this.state.currentWebViewUrl || '',
                description:
                    event.nativeEvent.description || 'This site did not load.',
            },
            'webview-error',
        )
    }
    handleMainWebViewHttpError = (event: WebViewHttpErrorEvent) => {
        this.captureMobileWebViewError(
            `main-webview:http-error:${event.nativeEvent.statusCode}`,
            new Error('Main WebView HTTP error'),
        )
        this.handleMainWebViewStartupFailure(
            {
                url:
                    event.nativeEvent.url || this.state.currentWebViewUrl || '',
                description: `This site returned HTTP ${event.nativeEvent.statusCode}.`,
            },
            'webview-http-error',
        )
    }
    handleMainWebViewRenderProcessGone = (
        event: WebViewRenderProcessGoneEvent,
    ) => {
        this.captureMobileWebViewError(
            `main-webview:render-process-gone:${event.nativeEvent.didCrash ? 'crash' : 'killed'}`,
            new Error('Main WebView render process gone'),
        )
        this.handleMainWebViewStartupFailure(
            {
                url: this.state.currentWebViewUrl || '',
                description: 'The embedded browser process stopped.',
            },
            'webview-render-process-gone',
        )
    }
    handleChildWebViewRenderProcessGone = (
        event: WebViewRenderProcessGoneEvent,
    ) => {
        this.captureMobileWebViewError(
            `child-webview:render-process-gone:${event.nativeEvent.didCrash ? 'crash' : 'killed'}`,
            new Error('Child WebView render process gone'),
        )
        this.setChildWebViewState((state) =>
            state
                ? {
                      ...state,
                      error: {
                          url: state.url,
                          description: 'The embedded browser process stopped.',
                      },
                      isLoading: false,
                  }
                : state,
        )
    }
    openFailedPageInBrowser = () => {
        const targetUrl = this.getFailedPageUrl(this.state)
        if (!targetUrl) {
            return
        }
        void this.services.nativeLinking.openUrl(targetUrl)
    }
    handleShouldStartLoadForSurface = (
        request: ShouldStartLoadRequest,
        surface: Exclude<MobileBrowserWebViewSurface, 'auth' | 'bridge'>,
    ) => {
        const isTopFrame = isTopFrameNavigation(request)
        // A website's own sign-in in the website view stays the website's.
        const oauthProvider =
            isTopFrame && surface === 'main'
                ? getSupportedMobileOAuthProviderForUrl(request.url)
                : null
        if (oauthProvider) {
            this.requestAuthFromWebViewSurface(
                `${surface}-webview-oauth-navigation`,
                surface,
            )
            return false
        }
        if (shouldBlockMobileWebViewExternalAppNavigation(request.url)) {
            return false
        }
        if (this.isAuthSessionNavigation(request.url)) {
            return false
        }
        if (
            isHttpUrl(request.url) ||
            isSameOriginAsDashboard(request.url, this.mobileDashboardUrl) ||
            (isInternalWebViewUrl(request.url) && !isTopFrame) ||
            !isTopFrame
        ) {
            return true
        }
        return false
    }
    handleShouldStartLoad = (request: ShouldStartLoadRequest) => {
        return this.handleShouldStartLoadForSurface(request, 'main')
    }
    /**
     * A navigation to a Memex page with a session in its fragment: that page
     * would sign the shared origin storage into the session's account.
     */
    private isAuthSessionNavigation(url: string): boolean {
        return (
            isSameOriginAsDashboard(url, this.mobileDashboardUrl) &&
            hasAuthSessionFragment(url)
        )
    }
    handleAuthShouldStartLoad = (request: ShouldStartLoadRequest) => {
        return !this.isAuthSessionNavigation(request.url)
    }
    handleChildShouldStartLoad = (request: ShouldStartLoadRequest) => {
        // A website may frame or open Memex's own pages, which share the
        // signed-in origin storage. Frames are blocked; a top-level Memex
        // page opens in the main view, without a session fragment.
        if (isSameOriginAsDashboard(request.url, this.mobileDashboardUrl)) {
            if (isTopFrameNavigation(request)) {
                this.closeChildWebView()
                if (
                    isMobileDashboardUrl({
                        url: request.url,
                        dashboardUrl: this.mobileDashboardUrl,
                    }) &&
                    !resolveMobileViewerDestinationUrl({
                        url: request.url,
                        dashboardUrl: this.mobileDashboardUrl,
                    })
                ) {
                    this.ensureDashboardInMainWebView()
                } else {
                    this.openUrlInMainWebView(request.url, {
                        returnToDashboard: true,
                    })
                }
            }
            return false
        }
        const viewerDestinationUrl = isTopFrameNavigation(request)
            ? resolveMobileViewerDestinationUrl({
                  url: request.url,
                  dashboardUrl: this.mobileDashboardUrl,
              })
            : null
        if (viewerDestinationUrl) {
            this.closeChildWebView()
            this.openUrlInMainWebView(viewerDestinationUrl, {
                returnToDashboard: true,
            })
            return false
        }
        return this.handleShouldStartLoadForSurface(request, 'child')
    }
    handleOAuthOverlayShouldStartLoad = (request: ShouldStartLoadRequest) => {
        const callbackUrl = this.state.oauthOverlayState?.callbackUrl
        if (
            callbackUrl &&
            isTopFrameNavigation(request) &&
            isMatchingOAuthCallbackUrl(request.url, callbackUrl)
        ) {
            this.handleOAuthOverlayCallback(request.url)
            return false
        }
        return true
    }
    handleChildOpenWindow = (event: WebViewOpenWindowEvent) => {
        const targetUrl = event.nativeEvent.targetUrl
        if (!targetUrl) {
            return
        }
        if (shouldBlockMobileWebViewExternalAppNavigation(targetUrl)) {
            return
        }
        if (shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
            const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
                url: targetUrl,
                dashboardUrl: this.mobileDashboardUrl,
            })
            if (viewerDestinationUrl) {
                this.closeChildWebView()
                this.openUrlInMainWebView(viewerDestinationUrl, {
                    returnToDashboard: true,
                })
                return
            }
            this.openUrlInChildWebView(targetUrl)
            return
        }
    }
    handleSaveFeedbackTopUpCredits = () => {
        void this.openSaveUrlTopUp()
    }
    handleSaveFeedbackOpenSupport = () => {
        void this.openSaveUrlFailureSupport()
    }
    closeAuthWebView = () => {
        this.pendingChildWebViewOpen = null
        this.setAuthWebViewState(null)
    }
    closeImageFullscreen = () => {
        this.setImageFullscreenState(null)
    }
    handleOAuthOverlayClose = () => {
        this.closeOAuthOverlay('OAuth login cancelled')
    }
    handleOAuthOverlayError = (description: string) => {
        this.setOAuthOverlayState((currentState) =>
            currentState
                ? {
                      ...currentState,
                      error: description,
                  }
                : currentState,
        )
    }
    /** The sidebar view's page on the instance origin, hosted or self-hosted. */
    private get sidebarViewUrl() {
        return buildMobileWebViewUrl(
            this.services.nativeRuntime.getMobileWebAppUrl(
                MOBILE_SIDEBAR_PAGE_PATH,
            ),
            { mobilePlatform: this.services.nativeRuntime.platform },
        )
    }
    /**
     * The sidebar view is trusted while the sending frame is on the instance
     * origin and its top-level page, as native events report it, is the
     * sidebar page. Android reports only the sender's origin.
     */
    private isTrustedSidebarViewMessage(event: WebViewMessageEvent): boolean {
        return (
            isSameOriginAsDashboard(
                event.nativeEvent.url,
                this.mobileDashboardUrl,
            ) &&
            isMobileSidebarPageUrl(
                this.sidebarViewNavigationUrl,
                this.mobileDashboardUrl,
            )
        )
    }
    /**
     * Sends a page helper message to the sidebar view, or holds it until the
     * sidebar view is ready. The queue is bounded; a full queue drops it.
     */
    private sendToSidebarView(
        message: MobileSidebarRelayMessage | MobileSidebarCommandMessage,
        length: number,
    ) {
        if (this.isSidebarViewReady) {
            this.dispatchBrowserBridgeMessageToWebView('sidebar', message)
            return
        }
        if (
            this.pendingSidebarMessages.length >=
                MOBILE_SIDEBAR_QUEUE_MAX_MESSAGES ||
            this.pendingSidebarMessagesLength + length >
                MOBILE_SIDEBAR_QUEUE_MAX_LENGTH
        ) {
            return
        }
        this.pendingSidebarMessages.push(message)
        this.pendingSidebarMessagesLength += length
    }
    private clearPendingSidebarMessages() {
        this.pendingSidebarMessages = []
        this.pendingSidebarMessagesLength = 0
    }
    /**
     * Tells the sidebar view which page the website view shows, from native
     * navigation state only. Sent when it changed since the last one.
     */
    private syncSidebarPageContext() {
        const childWebViewState = this.state.childWebViewState
        if (!this.isSidebarViewReady || !childWebViewState) {
            return
        }
        const context: MobileSidebarPageContext = {
            url: this.childPageUrl,
            title: this.childMainFrameTitle,
            documentKey: this.childDocumentKey,
            canGoBack:
                (childWebViewState.navigationState?.canGoBack ?? false) ||
                this.dashboardReturnState != null,
            canGoForward:
                childWebViewState.navigationState?.canGoForward ?? false,
            isLoading: childWebViewState.isLoading,
            savedUrl: childWebViewState.savedUrl ?? null,
        }
        const serializedContext = JSON.stringify(context)
        if (serializedContext === this.lastSentSidebarPageContext) {
            return
        }
        this.lastSentSidebarPageContext = serializedContext
        this.dispatchBrowserBridgeMessageToWebView('sidebar', {
            type: MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
            context,
        })
    }
    /**
     * Tells a ready sidebar view that the current document's page helper is
     * listening, after the page context of that document. A sidebar view that
     * gets ready later hears it in `handleSidebarViewReady`.
     */
    private sendPageHelperReadyToSidebarView() {
        if (
            !this.isSidebarViewReady ||
            this.childPageHelperReadyDocumentKey !== this.childDocumentKey
        ) {
            return
        }
        this.syncSidebarPageContext()
        this.dispatchBrowserBridgeMessageToWebView('sidebar', {
            type: MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
            documentKey: this.childDocumentKey,
        })
    }
    private handleSidebarViewReady() {
        this.isSidebarViewReady = true
        this.lastSentSidebarPageContext = null
        this.syncSidebarPageContext()
        this.sendPageHelperReadyToSidebarView()
        const pendingMessages = this.pendingSidebarMessages
        this.clearPendingSidebarMessages()
        for (const message of pendingMessages) {
            this.dispatchBrowserBridgeMessageToWebView('sidebar', message)
        }
    }
    /** A sidebar view that is not loaded or not open, and its queue. */
    private resetSidebarView() {
        this.isSidebarViewReady = false
        this.sidebarViewHasOpenOverlay = false
        this.sidebarViewNavigationUrl = null
        this.lastSentSidebarPageContext = null
        this.clearPendingSidebarMessages()
        if (this.state.sidebarPanel.isOpen) {
            this.setState({
                sidebarPanel: { ...this.state.sidebarPanel, isOpen: false },
            })
        }
    }
    /** Without a website view there is no sidebar view and no page. */
    private releaseSidebarViewWithoutChild = () => {
        if (this.state.childWebViewState) {
            return
        }
        this.childMainFrameUrl = null
        this.childMainFrameTitle = null
        this.childPageHelperReadyDocumentKey = null
        this.resetSidebarView()
    }
    private applySidebarPanelRequest(message: MobileSidebarPanelMessage) {
        if (message.layout === 'side' && message.sideWidthPx == null) {
            this.services.errorHandling.captureMessage(
                'The sidebar view asked for a side panel without a width',
                { context: 'sidebar-view:panel' },
            )
            return
        }
        this.setState({
            sidebarPanel: {
                isOpen: message.request === 'open',
                layout: message.layout,
                sideWidthPx:
                    message.layout === 'side'
                        ? (message.sideWidthPx ?? null)
                        : null,
            },
        })
    }
    /** Closes the panel and tells the sidebar view, which owns its own UI. */
    private closeSidebarPanel() {
        const panel = this.state.sidebarPanel
        this.setState({ sidebarPanel: { ...panel, isOpen: false } })
        if (this.isSidebarViewReady && panel.layout) {
            this.dispatchBrowserBridgeMessageToWebView('sidebar', {
                type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
                request: 'close',
                layout: panel.layout,
                sideWidthPx: panel.sideWidthPx ?? undefined,
            })
        }
    }
    /**
     * Sends a sidebar view message to the website view only for the document
     * it names, and only into the page at that document's native URL: a
     * script injected during a navigation can run in the next document. A
     * message dropped in an in-page URL change is sent again by the sidebar
     * view on the new page context.
     */
    private relaySidebarMessageToChild(message: MobileSidebarRelayMessage) {
        const pageUrl = this.childPageUrl
        if (
            !pageUrl ||
            getMobilePageBridgeDocumentKey(message) !== this.childDocumentKey
        ) {
            return
        }
        let script: string
        try {
            if (new URL(pageUrl).origin === 'null') {
                return
            }
            script = buildDocumentGuardedScript(
                pageUrl,
                buildMobileNativeBridgeDispatchScript(message),
            )
        } catch {
            return
        }
        this.injectJavaScriptIntoWebViewSurface('child', script)
    }
    /** Links from the sidebar view open in the website view, or Memex viewer links in the main view. */
    private openUrlFromSidebarView(params: {
        url: string
        savedUrl?: string
        selectorId?: string
    }) {
        if (!shouldOpenUrlInMobileWebViewBrowser(params.url)) {
            return
        }
        const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
            url: params.url,
            dashboardUrl: this.mobileDashboardUrl,
        })
        if (viewerDestinationUrl) {
            this.closeChildWebView()
            this.openUrlInMainWebView(viewerDestinationUrl, {
                returnToDashboard: true,
            })
            return
        }
        if (isYouTubeUrl(params.url)) {
            this.updateMobileActionSidebarVisibility(true)
        }
        this.openUrlInChildWebView(params.url, {
            savedUrl: params.savedUrl,
            selectorId: params.selectorId,
        })
    }
    /** Saves a web page the sidebar view asked for, with the native session. */
    private runSidebarSaveUrlRequest(params: {
        requestId: string
        url: string
    }) {
        if (!isHttpUrl(params.url)) {
            return
        }
        this.registerSaveUrlRequest({
            requestId: params.requestId,
            url: params.url,
            source: 'child-runtime',
            phase: 'sent',
        })
        this.setChildWebViewState((state) =>
            keepSaveUrlRequestPending(state, params.url, 'child-runtime'),
        )
        void (async () => {
            const authSession = this.effectiveNativeAuthSession
            if (!authSession) {
                this.finishNativeShareSaveRequest({
                    requestId: params.requestId,
                    errorMessage: 'Sign in required to save this URL.',
                })
                return
            }

            const lifecycle = {
                request: this.saveUrlRequests[params.requestId],
                signal: this.signal,
            }
            try {
                await this.background.welcome.saveSidebarPage({
                    url: params.url,
                    authSession,
                })
                this.finishNativeShareSaveRequest({
                    requestId: params.requestId,
                    lifecycle,
                })
            } catch (error) {
                const errorCode =
                    error instanceof Error &&
                    typeof (error as Error & { errorCode?: unknown })
                        .errorCode === 'string'
                        ? (error as Error & { errorCode?: string }).errorCode
                        : undefined
                this.finishNativeShareSaveRequest({
                    requestId: params.requestId,
                    errorMessage:
                        error instanceof Error ? error.message : String(error),
                    errorCode,
                    lifecycle,
                })
            }
        })()
    }
    /**
     * Messages from the sidebar view: the page relay, its panel, and the
     * trusted requests the in-page sidebar used to send. Taken only from the
     * sidebar page on the instance origin.
     */
    handleSidebarWebViewMessage = (event: WebViewMessageEvent) => {
        const data = event.nativeEvent.data
        if (
            !this.state.childWebViewState ||
            data.length > MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH ||
            !this.isTrustedSidebarViewMessage(event)
        ) {
            return
        }
        const message = parseMobileWebViewBridgeMessage(data)
        if (!message) {
            return
        }
        switch (message.type) {
            case MOBILE_SIDEBAR_READY_MESSAGE_TYPE:
                this.handleSidebarViewReady()
                return
            case MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE:
                this.applySidebarPanelRequest(message)
                return
            case MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
                if (isMobileShellColorThemeChangedEvent(message.event)) {
                    this.globalLogic.setColorThemeFromWebRuntime(
                        message.event.args[0].colorTheme,
                        message.event.args[0].colorThemePreference,
                    )
                    return
                }
                this.relaySidebarMessageToChild(message)
                return
            case MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
            case MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
                this.relaySidebarMessageToChild(message)
                return
            case MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE:
                void this.globalLogic.plugins.auth.setWebAuthState({
                    hasAuthSession: message.hasAuthSession,
                    userId: message.userId ?? null,
                    remainingUsageBalanceMicros:
                        message.remainingUsageBalanceMicros ?? null,
                })
                return
            case MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE:
                this.handleTrustedAuthSessionSync(message)
                return
            case MOBILE_AUTH_REQUIRED_MESSAGE_TYPE:
                this.requestAuthFromWebViewSurface(message.reason, 'sidebar')
                return
            case MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE:
                this.openUrlFromSidebarView(message)
                return
            case MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE:
                this.openExternalHttpUrl(message.url)
                return
            case MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE:
                this.runSidebarSaveUrlRequest(message)
                return
            case MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE:
                void this.runNativeUpgrade(
                    { requestId: message.requestId, source: message.source },
                    'sidebar',
                )
                return
            case MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE:
                void this.runNativeRestorePurchase(
                    { requestId: message.requestId, source: message.source },
                    'sidebar',
                )
                return
            case MOBILE_SHARE_REQUEST_MESSAGE_TYPE:
                void this.runNativeShare(
                    {
                        requestId: message.requestId,
                        source: message.source,
                        title: message.title,
                        text: message.text,
                        url: message.url,
                    },
                    'sidebar',
                )
                return
            case MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE:
                this.handleImageFullscreenRequest(message)
                return
            case MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE:
                this.services.nativeInteraction.vibrate(message.pattern)
                return
            case MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE:
                this.sidebarViewHasOpenOverlay = message.hasOpenOverlay
                return
            case MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE:
                if (message.command === 'back') {
                    this.handleChildBackNavigationRequest()
                } else {
                    this.childWebViewRef.current?.goForward()
                }
                return
            case MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE:
                if (message.reason === 'user-preference') {
                    this.updateMobileActionSidebarVisibility(message.isVisible)
                }
                return
            case MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
                this.reportWebViewRuntimeError(message, 'sidebar')
                return
            case MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
                this.services.errorHandling.captureError(
                    new Error(message.error),
                    {
                        context: 'sidebar-view:boot',
                        errorClass: 'yellow',
                    },
                )
                return
            case MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE:
                console.warn('[mobile-hotkey-diagnostic]', message)
                return
        }
    }
    /** A new sidebar document: it is not ready until it says so. */
    handleSidebarWebViewLoadStart = (event: WebViewNavigationEvent) => {
        this.resetSidebarView()
        this.sidebarViewNavigationUrl = event.nativeEvent.url
    }
    handleSidebarNavigationStateChange = (
        navigationState: WebViewNavigation,
    ) => {
        this.sidebarViewNavigationUrl = navigationState.url
    }
    /**
     * The sidebar view stays on its own page. Other web links open in the
     * website view; every other scheme is blocked.
     */
    handleSidebarShouldStartLoad = (request: ShouldStartLoadRequest) => {
        if (this.isAuthSessionNavigation(request.url)) {
            return false
        }
        if (!isTopFrameNavigation(request)) {
            return isHttpUrl(request.url) || isInternalWebViewUrl(request.url)
        }
        if (isMobileSidebarPageUrl(request.url, this.mobileDashboardUrl)) {
            return true
        }
        if (shouldOpenUrlInMobileWebViewBrowser(request.url)) {
            this.openUrlFromSidebarView({ url: request.url })
        }
        return false
    }
    /** No new windows: a web link opens in the website view. */
    handleSidebarOpenWindow = (event: WebViewOpenWindowEvent) => {
        const targetUrl = event.nativeEvent.targetUrl
        if (targetUrl && shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
            this.openUrlFromSidebarView({ url: targetUrl })
        }
    }
    handleSidebarWebViewRenderProcessGone = (
        event: WebViewRenderProcessGoneEvent,
    ) => {
        this.captureMobileWebViewError(
            `sidebar-view:render-process-gone:${event.nativeEvent.didCrash ? 'crash' : 'killed'}`,
            new Error('Sidebar WebView render process gone'),
        )
        this.resetSidebarView()
        this.setState({
            sidebarViewReloadKey: this.state.sidebarViewReloadKey + 1,
        })
    }
    getViewModel = (
        deps: Omit<
            WelcomeScreenLogicProps,
            | 'webViewRef'
            | 'childWebViewRef'
            | 'authWebViewRef'
            | 'sidebarWebViewRef'
        >,
        state: Readonly<WelcomeScreenState>,
    ) => {
        const tokens = deps.tokens
        const mobileShellBackground = tokens.background
        const mobileShellStatusBarStyle: StatusBarStyle =
            deps.globalState.colorTheme === 'dark' ? 'light' : 'dark'
        const hostEnvironment = this.getHostEnvironment(deps.windowDimensions)
        const isNativeDesktop = hostEnvironment.deviceType === 'desktop'
        const instance = deps.background.mobileInstance?.getInstance()
        const buildPreload = (sharedPayload?: unknown) =>
            buildWebViewPreloadScript({
                backgroundColor: mobileShellBackground,
                colorTheme: deps.globalState.colorTheme,
                storageStatements:
                    deps.background.welcome.buildWebViewPreloadStorageStatements(
                        {
                            sharedPayload,
                            colorThemePreference:
                                deps.globalState.colorThemePreference,
                        },
                    ),
            })
        const preloadScript = buildPreload(this.getForwardedSharePayload(state))
        const getWebViewUserAgent = (url: string | null | undefined) =>
            isNativeDesktop
                ? undefined
                : getMobileBrowserUserAgentForUrl(
                      url,
                      hostEnvironment.deviceType === 'tablet'
                          ? 'tablet'
                          : 'phone',
                      this.services.nativeRuntime.platform,
                  )
        const childInjectedJavaScriptBeforeContentLoaded =
            state.childWebViewState != null &&
            state.shouldMountChildWebView &&
            state.mobileActionSidebarVisible != null &&
            deps.globalState.hasLoadedStoredColorTheme
                ? buildChildInjectedJavaScriptBeforeContentLoaded({
                      // The website gets the theme, never the shared items.
                      preloadScript: buildPreload(),
                      mobileContentScriptRuntimeVersion:
                          this.getMobileContentScriptRuntimeVersion(state),
                      savedUrl: state.childWebViewState.savedUrl,
                      forceInitialSidebarOpen: true,
                      hostEnvironment,
                      forceDesktopSidebarLayout: isNativeDesktop,
                  })
                : ''
        // The main view and the auth modal can navigate to other sites; the
        // backend config, shared items and instance stay on Memex's origin.
        const webViewInjectedJavaScriptBeforeContentLoaded =
            buildOriginGuardedScript(
                new URL(this.mobileDashboardUrl).origin,
                buildInjectedJavaScriptBeforeContentLoaded({
                    preloadScript: `${this.services.nativeRuntime.webBackendConfigScript ?? ''}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}\n${preloadScript}`,
                    hostEnvironment: this.getMainHostEnvironment(
                        hostEnvironment,
                        instance,
                    ),
                }),
            )
        const sidebarInjectedJavaScriptBeforeContentLoaded =
            buildOriginGuardedScript(
                new URL(this.mobileDashboardUrl).origin,
                buildInjectedJavaScriptBeforeContentLoaded({
                    preloadScript: `${this.services.nativeRuntime.webBackendConfigScript ?? ''}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}`,
                    hostEnvironment,
                    forceDesktopSidebarLayout: isNativeDesktop,
                }),
            )
        // A self-hosted instance that does not load offers the way back to the default deployment.
        const defaultInstanceHost =
            instance?.selectedOrigin != null &&
            state.mainWebViewError != null &&
            isSameOriginAsDashboard(
                state.mainWebViewError.url,
                this.mobileDashboardUrl,
            )
                ? getMemexInstanceDisplayName(instance.defaultOrigin)
                : null

        return {
            authWebViewState: state.authWebViewState,
            childInjectedJavaScriptBeforeContentLoaded:
                childInjectedJavaScriptBeforeContentLoaded,
            childWebViewRuntimeKey: state.childWebViewState
                ? `${state.childWebViewState.url}:${state.childWebViewState.reloadKey}`
                : undefined,
            childWebViewState: state.childWebViewState,
            childWebViewUserAgent: getWebViewUserAgent(
                state.childWebViewState?.url,
            ),
            closeAuthWebView: this.closeAuthWebView,
            closeImageFullscreen: this.closeImageFullscreen,
            currentWebViewUrl: state.currentWebViewUrl,
            failedPageOpenTarget: getFailedPageOpenTarget(
                this.getFailedPageUrl(state) || '',
                this.services.nativeRuntime.platform,
            ),
            handleAuthWebViewMessage: this.handleAuthWebViewMessage,
            handleAuthShouldStartLoad: this.handleAuthShouldStartLoad,
            handleAuthWebViewOpenWindow: this.handleAuthWebViewOpenWindow,
            handleAuthWebViewNavigationStateChange:
                this.handleAuthWebViewNavigationStateChange,
            handleChildNavigationStateChange:
                this.handleChildNavigationStateChange,
            handleChildOpenWindow: this.handleChildOpenWindow,
            handleChildShouldStartLoad: this.handleChildShouldStartLoad,
            handleChildWebViewError: this.handleChildWebViewError,
            handleChildWebViewHttpError: this.handleChildWebViewHttpError,
            handleChildWebViewLoadEnd: this.handleChildWebViewLoadEnd,
            handleChildWebViewLoadStart: this.handleChildWebViewLoadStart,
            handleChildWebViewMessage: this.handleChildWebViewMessage,
            handleChildWebViewRenderProcessGone:
                this.handleChildWebViewRenderProcessGone,
            handleChildBackNavigationRequest:
                this.handleChildBackNavigationRequest,
            handleSavePageReturnToSourceApp:
                this.handleSavePageReturnToSourceApp,
            handleMainWebViewError: this.handleMainWebViewError,
            handleMainWebViewHttpError: this.handleMainWebViewHttpError,
            handleMainWebViewRenderProcessGone:
                this.handleMainWebViewRenderProcessGone,
            handleNavigationStateChange: this.handleNavigationStateChange,
            handleOAuthOverlayClose: this.handleOAuthOverlayClose,
            handleOAuthOverlayError: this.handleOAuthOverlayError,
            handleOAuthOverlayShouldStartLoad:
                this.handleOAuthOverlayShouldStartLoad,
            handleOpenWindow: this.handleOpenWindow,
            handleSaveFeedbackOpenSupport: this.handleSaveFeedbackOpenSupport,
            handleSaveFeedbackTopUpCredits: this.handleSaveFeedbackTopUpCredits,
            returnToDashboardFromSaveOverlay:
                this.returnToDashboardFromSaveOverlay,
            handleShouldStartLoad: this.handleShouldStartLoad,
            handleSidebarNavigationStateChange:
                this.handleSidebarNavigationStateChange,
            handleSidebarOpenWindow: this.handleSidebarOpenWindow,
            handleSidebarShouldStartLoad: this.handleSidebarShouldStartLoad,
            handleSidebarWebViewLoadStart: this.handleSidebarWebViewLoadStart,
            handleSidebarWebViewMessage: this.handleSidebarWebViewMessage,
            handleSidebarWebViewRenderProcessGone:
                this.handleSidebarWebViewRenderProcessGone,
            handleWebViewLoadEnd: this.handleWebViewLoadEnd,
            handleWebViewMessage: this.handleWebViewMessage,
            hasChildWebViewState: state.childWebViewState != null,
            isIosPlatform: this.isIosPlatform,
            isMainWebViewLoading: state.isMainWebViewLoading,
            isOutOfCreditsSaveFailure:
                state.saveUrlRequestFailureState != null &&
                isSaveContentInsufficientCreditsErrorCode(
                    state.saveUrlRequestFailureState.errorCode,
                ),
            imageFullscreenState: state.imageFullscreenState,
            mainWebViewError: state.mainWebViewError,
            defaultInstanceHost,
            returnToDefaultInstance: this.returnToDefaultInstance,
            mainWebViewUserAgent: getWebViewUserAgent(state.currentWebViewUrl),
            mobileActionSidebarVisible: state.mobileActionSidebarVisible,
            mobileShellBackground,
            mobileShellColorTheme: deps.globalState.colorTheme,
            mobileShellColorThemePreference:
                deps.globalState.colorThemePreference,
            mobileShellStatusBarStyle,
            oauthOverlayState: state.oauthOverlayState,
            openFailedPageInBrowser: this.openFailedPageInBrowser,
            retryFailedSaveUrlRequest: this.retryFailedSaveUrlRequest,
            returnToDashboardFromSaveFailure:
                this.returnToDashboardFromSaveFailure,
            safeAreaEdges: isNativeDesktop
                ? (['left', 'right'] as const)
                : (['top', 'left', 'right'] as const),
            saveFailureButtonBackground: tokens.foreground,
            saveFailureButtonText: tokens.background,
            saveFailureErrorBackground: tokens.muted,
            saveFailureIconBackground: tokens.destructive,
            saveFailureSecondaryBorder: tokens.border,
            saveFailureTextPrimary: tokens.foreground,
            saveFailureTextSecondary: tokens.mutedForeground,
            saveUrlRequestFailureState: state.saveUrlRequestFailureState,
            saveUrlSentPillState: state.saveUrlSentPillState,
            sidebarInjectedJavaScriptBeforeContentLoaded,
            sidebarViewUrl: this.sidebarViewUrl,
            sidebarWebViewUserAgent: getWebViewUserAgent(this.sidebarViewUrl),
            syncShellThemeToWebViews: this.syncShellThemeToWebViews,
            webViewInjectedJavaScriptBeforeContentLoaded,
        }
    }
}
