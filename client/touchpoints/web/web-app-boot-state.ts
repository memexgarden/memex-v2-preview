import type { TaskState } from '@app/common/features/core/logic/logic'
import type { UserDoc } from '@app/common/features/users/types'
import {
    isDashboardRootPath,
    isDashboardRootTarget,
} from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { isObsidianHostedDashboard } from '@/features/obsidian/hosted-dashboard'
import {
    buildAuthPath,
    buildAuthRedirectPath,
} from '@/features/auth/utils/post-auth-path'
import { isKindleImportAuthIntent } from '@/features/kindle-import/auth-intent'
import {
    getInactiveTwitterBotDashboardViewerState,
    normalizeTwitterBotDashboardTid,
    type TwitterBotDashboardViewerState,
} from '@/features/twitter-bot/utils/dashboard-viewer'
import { isAnonymousLandingDemoSearch } from '@/features/demo-mode/config'
import { parseOAuthCallbackUrl } from '@/features/auth/services/oauth-callback'
import { getMcpAppConnection } from '@/features/auth/services/mcp-app-session-service'
import { hasStoredWebSessionHint } from '@/setup/web-session-hint'
import {
    DEMO_MODE_QUERY_PARAM,
    normalizeDemoSlug,
} from '@app/common/features/demo-mode/types'
import { isMobileDashboardWebView } from './mobile-dashboard-offline-cache'
import { readPendingDashboardAuthRedirect } from './web-app-mobile-auth-sync'
import type {
    WebAppInnerLogicInputs,
    WebAppInnerLogicState,
} from './web-app-inner-logic'

const DASHBOARD_AUTH_REDIRECT_TTL_MS = 10000

export interface WebAppBootStateParams {
    loadState: TaskState
    hasAuthSession: boolean | null
    user: UserDoc | null
    pathname: string
    search: string
    pendingDashboardAuthRedirectAt?: number | null
    twitterBotDashboardViewer?: TwitterBotDashboardViewerState
    now?: number
    /**
     * The route found a stored session: it renders during the global load and
     * does not wait for the user. A lost session still redirects.
     */
    renderBeforeLoad?: boolean
}

export interface WebAppBootState {
    showBlockingLoader: boolean
    renderChildren: boolean
    redirectToAuth: boolean
    authPath: string | null
    clearPendingDashboardAuthRedirect: boolean
}

function hasPublicInviteToken(search: string): boolean {
    const inviteToken = new URLSearchParams(search).get('invite')?.trim()
    return Boolean(inviteToken)
}

function hasGrantedSharedDashboardTarget(search: string): boolean {
    const params = new URLSearchParams(search)
    return Boolean(
        params.get('sharedInvite')?.trim() ||
        params.get('sharedResourceId')?.trim(),
    )
}

function hasLandingDemoDashboardTarget(search: string): boolean {
    const slug = new URLSearchParams(search).get(DEMO_MODE_QUERY_PARAM)
    return normalizeDemoSlug(slug) != null
}

function normalizeRoutePath(pathname: string): string {
    const normalizedPath = pathname.replace(/\/+$/, '')
    return normalizedPath || '/'
}

function isGetStartedPath(pathname: string): boolean {
    return normalizeRoutePath(pathname) === '/get-started'
}

function requiresAuthenticatedRouteback(pathname: string): boolean {
    const routePath = normalizeRoutePath(pathname)
    return (
        routePath === '/ask' ||
        routePath === '/search' ||
        routePath === '/read' ||
        routePath.startsWith('/read/') ||
        routePath === '/auth/extension-pairing'
    )
}

function getAuthPath(pathname: string, search: string): string {
    return requiresAuthenticatedRouteback(pathname) ||
        (normalizeRoutePath(pathname) === '/dashboard' &&
            new URLSearchParams(search).get('settings') === 'admin') ||
        hasGrantedSharedDashboardTarget(search) ||
        isKindleImportAuthIntent(search)
        ? buildAuthRedirectPath({ pathname, search })
        : buildAuthPath(search)
}

function hasFreshPendingDashboardAuthRedirect(
    pendingAt: number | null | undefined,
    now: number,
): boolean {
    return (
        Number.isFinite(pendingAt) &&
        pendingAt != null &&
        now - pendingAt < DASHBOARD_AUTH_REDIRECT_TTL_MS
    )
}

/**
 * Dashboard visits that can render without the user's own session: the
 * Obsidian host, a demo, a public invite, a twitter bot viewer and a granted
 * shared resource.
 */
function isSessionlessDashboardVariant(search: string): boolean {
    return (
        isObsidianHostedDashboard(search) ||
        hasLandingDemoDashboardTarget(search) ||
        isAnonymousLandingDemoSearch(search) ||
        hasPublicInviteToken(search) ||
        normalizeTwitterBotDashboardTid(search) != null ||
        hasGrantedSharedDashboardTarget(search)
    )
}

/** The URL completes a sign-in, whose session the platform setup installs. */
function isCompletingSignIn(
    location: Pick<Location, 'pathname' | 'search' | 'hash'>,
): boolean {
    const callback = parseOAuthCallbackUrl(
        `${window.location.origin}${location.pathname}${location.search}${location.hash}`,
    )
    return Boolean(
        callback.code ||
        callback.accessToken ||
        callback.refreshToken ||
        callback.error,
    )
}

export interface DashboardRouteBoot {
    /** Set for a signed-out visit: the route sends it to this auth page at once. */
    authPath: string | null
    /** The visit has a stored session: the route renders during the global load. */
    renderBeforeLoad: boolean
}

/**
 * How the `/dashboard/*` route starts, decided before the platform setup. A
 * plain visit with a stored session renders during the global load. A plain
 * visit without one goes to the auth page at once, unless its session can
 * still arrive during boot. Every other visit waits for the global load.
 */
export function getDashboardRouteBoot(
    location: Pick<Location, 'pathname' | 'search' | 'hash'>,
): DashboardRouteBoot {
    const waitForLoad: DashboardRouteBoot = {
        authPath: null,
        renderBeforeLoad: false,
    }
    if (
        !isDashboardRootPath(location.pathname) ||
        isSessionlessDashboardVariant(location.search) ||
        isCompletingSignIn(location)
    ) {
        return waitForLoad
    }
    // An MCP app frame receives its own session from its host, and the
    // native app hands its session to the mobile WebView.
    const isMcpAppFrame = getMcpAppConnection() != null
    if (hasStoredWebSessionHint()) {
        return { authPath: null, renderBeforeLoad: !isMcpAppFrame }
    }
    const pendingRedirect = readPendingDashboardAuthRedirect()
    if (
        isMcpAppFrame ||
        isMobileDashboardWebView() ||
        hasFreshPendingDashboardAuthRedirect(
            pendingRedirect.pendingDashboardAuthRedirectAt,
            pendingRedirect.pendingDashboardAuthRedirectCheckedAt,
        )
    ) {
        return waitForLoad
    }
    return {
        authPath: getAuthPath(location.pathname, location.search),
        renderBeforeLoad: false,
    }
}

export function getWebAppBootState(
    params: WebAppBootStateParams,
): WebAppBootState {
    // The dashboard shows no full-page loader: until it renders, it shows nothing.
    const showBlockingLoader = !isDashboardRootPath(params.pathname)
    if (params.loadState === 'running' || params.loadState === 'pristine') {
        if (
            (isGetStartedPath(params.pathname) && params.user != null) ||
            params.renderBeforeLoad === true
        ) {
            return {
                showBlockingLoader: false,
                renderChildren: true,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        return {
            showBlockingLoader,
            renderChildren: false,
            redirectToAuth: false,
            authPath: null,
            clearPendingDashboardAuthRedirect: false,
        }
    }

    if (
        params.hasAuthSession !== true &&
        isDashboardRootPath(params.pathname)
    ) {
        if (isObsidianHostedDashboard(params.search)) {
            return {
                showBlockingLoader: false,
                renderChildren: true,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        if (hasLandingDemoDashboardTarget(params.search)) {
            return {
                showBlockingLoader: false,
                renderChildren: true,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        if (hasPublicInviteToken(params.search)) {
            return {
                showBlockingLoader: false,
                renderChildren: true,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        if (params.twitterBotDashboardViewer?.status === 'loading') {
            return {
                showBlockingLoader,
                renderChildren: false,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        if (params.twitterBotDashboardViewer?.status === 'active') {
            return {
                showBlockingLoader: false,
                renderChildren: true,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }
    }

    if (
        params.hasAuthSession == null ||
        (params.hasAuthSession === true && params.user == null)
    ) {
        const renderChildren = params.renderBeforeLoad === true
        return {
            showBlockingLoader: showBlockingLoader && !renderChildren,
            renderChildren,
            redirectToAuth: false,
            authPath: null,
            clearPendingDashboardAuthRedirect: false,
        }
    }

    if (
        params.hasAuthSession === false &&
        (isDashboardRootPath(params.pathname) ||
            requiresAuthenticatedRouteback(params.pathname))
    ) {
        const pendingAt = params.pendingDashboardAuthRedirectAt
        if (
            hasFreshPendingDashboardAuthRedirect(
                pendingAt,
                params.now ?? Date.now(),
            )
        ) {
            return {
                showBlockingLoader,
                renderChildren: false,
                redirectToAuth: false,
                authPath: null,
                clearPendingDashboardAuthRedirect: false,
            }
        }

        return {
            showBlockingLoader: false,
            renderChildren: false,
            redirectToAuth: true,
            authPath: getAuthPath(params.pathname, params.search),
            clearPendingDashboardAuthRedirect: pendingAt != null,
        }
    }

    return {
        showBlockingLoader: false,
        renderChildren: true,
        redirectToAuth: false,
        authPath: null,
        clearPendingDashboardAuthRedirect: false,
    }
}

export function isAuthLikePath(path: string): boolean {
    return path === '/auth' || path === '/auth/' || path === '/login'
}

export function shouldRouteDashboardUserToOnboarding(
    user: UserDoc | null,
): boolean {
    const onboardingPath = user?.onboardingPath
    return (
        onboardingPath != null &&
        onboardingPath.status === 'in_progress' &&
        onboardingPath.progress.questionnaire == null
    )
}

/** While the viewer is still inactive for a twitter bot link, boot treats it as loading. */
function getEffectiveTwitterBotDashboardViewer(
    inputs: WebAppInnerLogicInputs,
): TwitterBotDashboardViewerState {
    const viewer =
        inputs.twitterBotDashboardViewer ??
        getInactiveTwitterBotDashboardViewerState()
    return inputs.hasAuthSession !== true &&
        isDashboardRootTarget(inputs.pathname) &&
        inputs.twitterBotDashboardTid != null &&
        viewer.status === 'inactive'
        ? {
              status: 'loading' as const,
              requestedTid: inputs.twitterBotDashboardTid,
              twitterHandle: inputs.twitterBotDashboardTid,
              isReadOnly: true as const,
          }
        : viewer
}

export function getWebAppInnerBootState(
    inputs: WebAppInnerLogicInputs,
    state: WebAppInnerLogicState,
): WebAppBootState {
    return getWebAppBootState({
        loadState: inputs.loadState,
        hasAuthSession: inputs.hasAuthSession,
        user: inputs.user,
        pathname: inputs.pathname,
        search: inputs.search,
        pendingDashboardAuthRedirectAt: state.pendingDashboardAuthRedirectAt,
        now: state.pendingDashboardAuthRedirectCheckedAt,
        twitterBotDashboardViewer:
            getEffectiveTwitterBotDashboardViewer(inputs),
        renderBeforeLoad: inputs.renderBeforeLoad,
    })
}
