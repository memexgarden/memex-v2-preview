import {
    buildXLinkAuthRelayUrl,
    notifyHostedOAuthOpener,
    X_LINK_START_QUERY_PARAM,
    type HostedOAuthTokenMessage,
} from '@/features/auth/ui/hosted-oauth-popup'
import type { NavigateFunction } from 'react-router-dom'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import type { UserDoc } from '@app/common/features/users/types'
import { getTotalUsageBalanceMicros } from '@app/common/features/entitlements/utils/usage-balance'
import { isDashboardRootTarget } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { resolvePostAuthUser } from '@/features/auth/utils/post-auth-routing'
import { applyOAuthRelayProviderToken } from '@/features/auth/utils/oauth-relay-provider-token'
import { MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME } from '@/utils/open-in-viewer'
import { getDashboardAuthSyncConfig } from './app/auth-sync-config'
import { getInactiveTwitterBotDashboardViewerState } from '@/features/twitter-bot/utils/dashboard-viewer'
import { websiteSessionBackground } from './website-session'
import { isLandingDemoPricingHandoffSearch } from '@/features/demo-mode/config'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import {
    isAuthLikePath,
    shouldRouteDashboardUserToOnboarding,
    getWebAppInnerBootState,
} from './web-app-boot-state'
import {
    getAuthRelayKey,
    readPendingDashboardAuthRedirect,
    postMobileAuthStateSync,
    postMobileAuthSessionSync,
} from './web-app-mobile-auth-sync'

const MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS = 20
const MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS = 500

type GlobalState = OptionsContextType['globalState']

export type WebAppInnerLogicInputs = {
    auth: OptionsContextType['bgModules']['auth']
    bgModules: Pick<
        OptionsContextType['bgModules'],
        'onboarding' | 'errorHandling'
    >
    globalLogic: Pick<
        OptionsContextType['globalLogic'],
        | 'setTwitterBotDashboardViewer'
        | 'completeWebsiteAuthentication'
        | 'clearWebsiteAuthentication'
        | 'setTwitterClaimDashboardNotice'
        | 'requestUpgradeFlow'
        | 'applyPricingOnboardingCompletion'
    >
    hasAuthSession: GlobalState['hasAuthSession']
    loadState: TaskState
    user: GlobalState['user']
    pathname: string
    search: string
    twitterBotDashboardTid: string | null
    twitterBotDashboardViewer: GlobalState['twitterBotDashboardViewer']
    navigate: NavigateFunction
    /** The route found a stored session and renders during the global load. */
    renderBeforeLoad: boolean
}

export type WebAppInnerLogicState = {
    /** Read from storage with `checkedAt`, for the boot state's redirect timeout. */
    pendingDashboardAuthRedirectAt: number | null
    pendingDashboardAuthRedirectCheckedAt: number
}

/**
 * Keeps the web app's auth boot in step with the route and the global auth
 * state: resolves the twitter bot viewer, recovers a missing user profile,
 * syncs auth to the native shell, relays auth to the opener, and redirects.
 */
export class WebAppInnerLogic extends Logic<
    { initialInputs: WebAppInnerLogicInputs },
    WebAppInnerLogicState & {
        openPricingState: TaskState
        openPricingError: string | null
        twitterClaimNoticeError: boolean
    }
> {
    private hasOpenedPricing = false
    private hasStartedXLink = false
    private isReady = false
    private lastMobileAuthSessionSyncUserId: string | null = null
    private twitterBotViewerRunId = 0
    private twitterBotViewerInFlightTid: string | null = null
    private twitterBotViewerSettledTid: string | null = null
    private missingUserRecovery:
        | (Pick<WebAppInnerLogicInputs, 'auth' | 'globalLogic'> & {
              signal: AbortSignal
          })
        | null = null
    private twitterClaimNoticeRunId = 0
    private shouldClearPendingDashboardAuthRedirect = false

    constructor(deps: { initialInputs: WebAppInnerLogicInputs }) {
        super({
            deps,
            initialState: {
                ...readPendingDashboardAuthRedirect(),
                openPricingState: 'pristine',
                openPricingError: null,
                twitterClaimNoticeError: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.isReady = true
        const handleMobileDashboardNavigation = (event: Event): void => {
            this.navigateToMobileDashboardTarget(event)
        }
        window.addEventListener(
            MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME,
            handleMobileDashboardNavigation,
        )
        this.registerCleanup(() => {
            window.removeEventListener(
                MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME,
                handleMobileDashboardNavigation,
            )
        })
        this.syncTwitterBotDashboardViewer()
        this.recoverMissingDashboardUser()
        this.syncMobileAuthState()
        this.handleSignedInUser()
        this.routeDashboardUserToOnboarding()
        this.loadTwitterClaimDashboardNotice()
        this.clearPendingDashboardAuthRedirect()
        void this.openPricingFromUrl()
    }

    protected onInputsChange(previous: WebAppInnerLogicInputs): void {
        const inputs = this.currentInputs
        const changed = (key: keyof WebAppInnerLogicInputs) =>
            previous[key] !== inputs[key]
        if (
            changed('loadState') ||
            changed('hasAuthSession') ||
            changed('user') ||
            changed('pathname') ||
            changed('search')
        ) {
            this.refreshPendingDashboardAuthRedirect()
        }
        if (!this.isReady) {
            return
        }

        if (
            changed('auth') ||
            changed('globalLogic') ||
            changed('hasAuthSession') ||
            changed('pathname') ||
            changed('twitterBotDashboardViewer') ||
            changed('twitterBotDashboardTid')
        ) {
            this.syncTwitterBotDashboardViewer()
        }
        if (
            changed('auth') ||
            changed('globalLogic') ||
            changed('hasAuthSession') ||
            changed('loadState') ||
            changed('pathname') ||
            changed('user')
        ) {
            this.recoverMissingDashboardUser()
        }
        if (
            changed('auth') ||
            changed('hasAuthSession') ||
            previous.user?.id !== inputs.user?.id ||
            previous.user?.entitlements !== inputs.user?.entitlements
        ) {
            this.syncMobileAuthState()
        }
        if (
            changed('auth') ||
            changed('user') ||
            getAuthRelayKey(previous) !== getAuthRelayKey(inputs)
        ) {
            this.handleSignedInUser()
        }
        if (
            changed('hasAuthSession') ||
            changed('pathname') ||
            changed('navigate') ||
            changed('user')
        ) {
            this.routeDashboardUserToOnboarding()
        }
        if (
            changed('globalLogic') ||
            changed('hasAuthSession') ||
            changed('pathname') ||
            changed('user')
        ) {
            this.loadTwitterClaimDashboardNotice()
        }
        this.clearPendingDashboardAuthRedirect()
        void this.openPricingFromUrl()
    }

    private async openPricingFromUrl(): Promise<void> {
        const { user, search, pathname, globalLogic, bgModules } =
            this.currentInputs
        if (
            (pathname !== '/dashboard' &&
                !pathname.startsWith('/dashboard/')) ||
            new URLSearchParams(search).get('pricing') !== '1'
        ) {
            this.hasOpenedPricing = false
            return
        }
        if (this.signal.aborted || this.hasOpenedPricing || !user) return

        this.hasOpenedPricing = true
        await this.executeTask('openPricing', async () => {
            try {
                if (isLandingDemoPricingHandoffSearch(search)) {
                    const result =
                        await bgModules.onboarding.completeCurrentOnboarding()
                    if (this.signal.aborted) return
                    if (!result) {
                        throw new Error(
                            'Onboarding completion could not be resolved',
                        )
                    }
                    globalLogic.applyPricingOnboardingCompletion(result)
                }
                if (
                    this.currentInputs.pathname !== pathname ||
                    this.currentInputs.search !== search
                )
                    return
                await globalLogic.requestUpgradeFlow({ source: 'pricing-link' })
                if (this.signal.aborted) return
            } catch (error) {
                bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'open pricing from URL',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        })
    }

    private navigateToMobileDashboardTarget(event: Event): void {
        const detail = (
            event as CustomEvent<{
                url?: unknown
            }>
        ).detail
        if (typeof detail?.url !== 'string') {
            return
        }
        try {
            const target = new URL(detail.url, window.location.origin)
            if (target.origin !== window.location.origin) {
                return
            }
            this.currentInputs.navigate(
                `${target.pathname}${target.search}${target.hash}`,
            )
        } catch {
            return
        }
    }

    private syncTwitterBotDashboardViewer(): void {
        const {
            auth,
            globalLogic,
            hasAuthSession,
            pathname,
            twitterBotDashboardTid,
        } = this.currentInputs
        const twitterBotDashboardViewer =
            this.currentInputs.twitterBotDashboardViewer ??
            getInactiveTwitterBotDashboardViewerState()
        if (
            hasAuthSession === true ||
            !isDashboardRootTarget(pathname) ||
            twitterBotDashboardTid == null
        ) {
            this.twitterBotViewerRunId += 1
            this.twitterBotViewerInFlightTid = null
            this.twitterBotViewerSettledTid = null
            if (twitterBotDashboardViewer.status !== 'inactive') {
                globalLogic.setTwitterBotDashboardViewer(
                    getInactiveTwitterBotDashboardViewerState(),
                )
            }
            return
        }
        // A lookup for this tid is running, or already settled (including an
        // error): do not restart it, or its own state writes would loop.
        if (
            this.twitterBotViewerInFlightTid === twitterBotDashboardTid ||
            this.twitterBotViewerSettledTid === twitterBotDashboardTid
        ) {
            return
        }
        const currentViewerState = twitterBotDashboardViewer
        const hasResolvedViewerState =
            currentViewerState.status === 'active' ||
            currentViewerState.status === 'claimed' ||
            currentViewerState.status === 'not-found'
        const needsTwitterProfileHydration =
            (currentViewerState.status === 'active' ||
                currentViewerState.status === 'claimed') &&
            currentViewerState.twitterProfile == null
        if (
            currentViewerState.requestedTid === twitterBotDashboardTid &&
            hasResolvedViewerState &&
            !needsTwitterProfileHydration
        ) {
            return
        }
        this.twitterBotViewerRunId += 1
        const runId = this.twitterBotViewerRunId
        this.twitterBotViewerInFlightTid = twitterBotDashboardTid
        this.twitterBotViewerSettledTid = null
        const isCurrent = () =>
            runId === this.twitterBotViewerRunId && !this.signal.aborted
        const settle = () => {
            this.twitterBotViewerInFlightTid = null
            this.twitterBotViewerSettledTid = twitterBotDashboardTid
        }
        if (
            currentViewerState.status !== 'loading' ||
            currentViewerState.requestedTid !== twitterBotDashboardTid
        ) {
            globalLogic.setTwitterBotDashboardViewer({
                status: 'loading',
                requestedTid: twitterBotDashboardTid,
                twitterHandle: twitterBotDashboardTid,
                isReadOnly: true as const,
            })
        }
        void auth
            .resolveTwitterBotDashboardViewer({
                tid: twitterBotDashboardTid,
            })
            .then((viewerState) => {
                if (!isCurrent()) {
                    return
                }
                settle()
                globalLogic.setTwitterBotDashboardViewer({
                    ...viewerState,
                    requestedTid: twitterBotDashboardTid,
                })
            })
            .catch((error: unknown) => {
                if (!isCurrent()) {
                    return
                }
                settle()
                console.error(
                    'Failed to resolve twitter bot dashboard viewer',
                    error,
                )
                globalLogic.setTwitterBotDashboardViewer({
                    status: 'error',
                    requestedTid: twitterBotDashboardTid,
                    twitterHandle: twitterBotDashboardTid,
                    isReadOnly: true,
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Unknown twitter bot dashboard viewer error',
                })
            })
    }

    /** Signs out a session whose user profile never appears, so boot cannot hang. */
    private recoverMissingDashboardUser(): void {
        const { auth, globalLogic, hasAuthSession, loadState, pathname, user } =
            this.currentInputs
        if (
            (!isDashboardRootTarget(pathname) && !isAuthLikePath(pathname)) ||
            loadState !== 'success' ||
            hasAuthSession !== true ||
            user != null ||
            typeof auth.getCurrentUser !== 'function'
        ) {
            this.missingUserRecovery = null
            return
        }
        const signal = this.signal
        if (
            this.missingUserRecovery?.signal === signal &&
            this.missingUserRecovery.auth === auth &&
            this.missingUserRecovery.globalLogic === globalLogic
        ) {
            return
        }
        const recovery = { auth, globalLogic, signal }
        this.missingUserRecovery = recovery
        const isCurrent = () =>
            this.missingUserRecovery === recovery && !signal.aborted
        void (async () => {
            try {
                let currentAuthUserExists = true
                for (
                    let attempt = 0;
                    attempt < MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS;
                    attempt += 1
                ) {
                    const currentUser = await resolvePostAuthUser({ auth })
                    if (!isCurrent()) {
                        return
                    }
                    if (currentUser) {
                        globalLogic.completeWebsiteAuthentication(
                            currentUser as UserDoc,
                            currentUser.entitlements ?? null,
                        )
                        return
                    }
                    if (typeof auth.getCurrentAuthUser !== 'function') {
                        return
                    }
                    const currentAuthUser = await auth.getCurrentAuthUser()
                    if (!isCurrent()) {
                        return
                    }
                    currentAuthUserExists = currentAuthUser != null
                    if (!currentAuthUserExists) {
                        break
                    }
                    await new Promise<void>((resolve) => {
                        window.setTimeout(
                            resolve,
                            MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS,
                        )
                    })
                    if (!isCurrent()) {
                        return
                    }
                }
                if (currentAuthUserExists) {
                    console.error(
                        'Authenticated dashboard session has no user profile after recovery attempts; signing out to avoid indefinite boot loader',
                    )
                }
                if (typeof auth.signOut === 'function') {
                    await auth.signOut()
                }
                if (isCurrent()) {
                    globalLogic.clearWebsiteAuthentication()
                }
            } catch (error) {
                console.error(
                    'Failed to resolve missing dashboard user during boot',
                    error,
                )
            } finally {
                if (this.missingUserRecovery === recovery) {
                    this.missingUserRecovery = null
                }
            }
        })()
    }

    private syncMobileAuthState(): void {
        const { auth, hasAuthSession, user } = this.currentInputs
        if (
            typeof window === 'undefined' ||
            hasAuthSession == null ||
            (hasAuthSession && !user)
        ) {
            return
        }
        const entitlements = user?.entitlements ?? null
        postMobileAuthStateSync({
            windowObject: window,
            hasAuthSession,
            userId: user?.id ?? null,
            remainingUsageBalanceMicros:
                entitlements != null
                    ? getTotalUsageBalanceMicros(entitlements)
                    : undefined,
        })
        if (!hasAuthSession || !user) {
            this.lastMobileAuthSessionSyncUserId = null
            return
        }
        if (this.lastMobileAuthSessionSyncUserId === user.id) {
            return
        }
        this.lastMobileAuthSessionSyncUserId = user.id
        void auth
            .refreshIdToken()
            .then((session) => {
                postMobileAuthSessionSync({
                    windowObject: window,
                    session,
                })
            })
            .catch((error) => {
                this.lastMobileAuthSessionSyncUserId = null
                console.error('Failed to sync mobile auth session', error)
            })
    }

    private handleSignedInUser(): void {
        const { auth, user, search, pathname, hasAuthSession } =
            this.currentInputs
        if (!user) {
            return
        }
        if (typeof window !== 'undefined') {
            this.clearStoredDashboardAuthRedirect()
        }
        const xLinkRequestId = new URLSearchParams(search).get(
            X_LINK_START_QUERY_PARAM,
        )
        if (xLinkRequestId && hasAuthSession === true) {
            this.startXLink(xLinkRequestId)
            return
        }
        const authSyncConfig = getDashboardAuthSyncConfig({
            search,
            pathname,
            hasUser: hasAuthSession === true,
        })
        if (!authSyncConfig.shouldHandleAuthRelay) {
            return
        }
        const requestId = authSyncConfig.requestId!
        const handleAuthRelay = async () => {
            const session = await auth.refreshIdToken()
            const message: HostedOAuthTokenMessage = {
                type: 'MEMEX_AUTH_TOKEN',
                requestId,
                session: applyOAuthRelayProviderToken(session, requestId),
            }
            notifyHostedOAuthOpener(window, message)
            setTimeout(() => {
                window.close()
            }, 1000)
        }
        void handleAuthRelay().catch((error) => {
            console.error('Auth relay failed', error)
        })
    }

    /**
     * Settings opens this page to link X (also from the extension). Starting
     * the link here lets this page's auth client take the callback; the relay
     * page it returns to sends the session to the opener.
     */
    private startXLink(requestId: string): void {
        if (this.hasStartedXLink || typeof window === 'undefined') {
            return
        }
        this.hasStartedXLink = true
        void this.currentInputs.auth
            .linkOAuthIdentity('twitter', {
                redirectTo: buildXLinkAuthRelayUrl(
                    new URL('/dashboard', window.location.origin).href,
                    requestId,
                ),
            })
            .catch((error) => {
                console.error('Starting the X link failed', error)
            })
    }

    private routeDashboardUserToOnboarding(): void {
        const { hasAuthSession, pathname, navigate, search, user } =
            this.currentInputs
        const params = new URLSearchParams(search)
        const instance = getMemexWebRuntimeConfig()
        if (
            !isDashboardRootTarget(pathname) ||
            params.get('pricing') === '1' ||
            (params.get('settings') === 'admin' &&
                instance != null &&
                instance.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN) ||
            hasAuthSession !== true ||
            !shouldRouteDashboardUserToOnboarding(user)
        ) {
            return
        }
        navigate('/get-started', { replace: true })
    }

    private loadTwitterClaimDashboardNotice(): void {
        this.twitterClaimNoticeRunId += 1
        const runId = this.twitterClaimNoticeRunId
        const { auth, bgModules, globalLogic, hasAuthSession, pathname, user } =
            this.currentInputs
        this.setState({ twitterClaimNoticeError: false })
        if (
            typeof window === 'undefined' ||
            !isDashboardRootTarget(pathname) ||
            hasAuthSession !== true ||
            user == null ||
            globalLogic == null
        ) {
            return
        }
        void auth
            .consumeTwitterClaimDashboardNotice()
            .then((mismatchNotice) => {
                if (
                    runId !== this.twitterClaimNoticeRunId ||
                    this.signal.aborted ||
                    mismatchNotice == null
                ) {
                    return
                }
                globalLogic.setTwitterClaimDashboardNotice(mismatchNotice)
            })
            .catch((error) => {
                bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'web-app:twitter-claim-dashboard-notice',
                        errorClass: 'yellow',
                    },
                })
                if (
                    runId !== this.twitterClaimNoticeRunId ||
                    this.signal.aborted
                ) {
                    return
                }
                this.setState({ twitterClaimNoticeError: true })
            })
    }

    /** Clears the stored redirect when the boot state starts asking for it. */
    private clearPendingDashboardAuthRedirect(): void {
        const shouldClear = getWebAppInnerBootState(
            this.currentInputs,
            this.state,
        ).clearPendingDashboardAuthRedirect
        const startedAsking =
            shouldClear && !this.shouldClearPendingDashboardAuthRedirect
        this.shouldClearPendingDashboardAuthRedirect = shouldClear
        if (!startedAsking || typeof window === 'undefined') {
            return
        }
        this.clearStoredDashboardAuthRedirect()
    }

    private clearStoredDashboardAuthRedirect(): void {
        websiteSessionBackground.clearDashboardAuthRedirectPending()
        this.refreshPendingDashboardAuthRedirect()
        this.shouldClearPendingDashboardAuthRedirect = getWebAppInnerBootState(
            this.currentInputs,
            this.state,
        ).clearPendingDashboardAuthRedirect
    }

    /** Re-reads the pending redirect; the time only matters while one is pending. */
    private refreshPendingDashboardAuthRedirect(): void {
        const next = readPendingDashboardAuthRedirect()
        if (
            next.pendingDashboardAuthRedirectAt == null &&
            this.state.pendingDashboardAuthRedirectAt == null
        ) {
            return
        }
        this.setState(next)
    }
}

export { WebAppRouteKeyboardShortcutsLogic } from './web-app-route-keyboard-shortcuts-logic'
