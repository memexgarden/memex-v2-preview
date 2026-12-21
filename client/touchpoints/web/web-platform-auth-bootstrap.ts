import type { DemoModeConfig } from '@app/common/features/demo-mode/types'
import { storeOAuthRelayProviderToken } from '@/features/auth/utils/oauth-relay-provider-token'
import type { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import { isObsidianHostedDashboard } from '@/features/obsidian/hosted-dashboard'
import type { setupBackgroundModules } from '@/background-worker/modules'
import type { setupBackgroundServices } from '@/services/background'
import { timeDashboardLoad } from '@/utils/dashboard-load-benchmark'
import { initializeModules } from './initialize-web-modules'
import { isMobileDashboardWebView } from './mobile-dashboard-offline-cache'
import { SignedInCookieStorage } from './signed-in-cookie-storage'

type WebPlatformBgServices = ReturnType<typeof setupBackgroundServices>
type WebPlatformBgModules = ReturnType<typeof setupBackgroundModules>

export async function exchangeOAuthCodeFromUrl(params: {
    bgServices: WebPlatformBgServices
    queryParams: URLSearchParams
    oauthCode: string
}): Promise<{
    providerToken?: string | null
    providerRefreshToken?: string | null
}> {
    const { bgServices, queryParams, oauthCode } = params
    try {
        const session = await timeDashboardLoad(
            'auth:exchange-code-for-session',
            () => bgServices.auth.exchangeOAuthCodeForSession(oauthCode),
        )
        storeOAuthRelayProviderToken({
            requestId: queryParams.get('requestId'),
            providerToken: session.providerToken,
            providerRefreshToken: session.providerRefreshToken,
        })
        const authKeys = new Set([
            'code',
            'state',
            'error',
            'error_code',
            'error_description',
        ])
        const cleaned = new URLSearchParams(window.location.search)
        Array.from(cleaned.keys()).forEach((key) => {
            if (authKeys.has(key)) {
                cleaned.delete(key)
            }
        })
        const nextSearch = cleaned.toString()
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        window.history.replaceState(window.history.state, '', nextUrl)
        return {
            providerToken: session.providerToken,
            providerRefreshToken: session.providerRefreshToken,
        }
    } catch (error) {
        console.error('[Auth] OAuth code exchange failed:', error)
        return {}
    }
}

export async function initializeWebPlatformAuthAndModules(params: {
    bgServices: WebPlatformBgServices
    modules: WebPlatformBgModules
    globalLogic: OptionsScriptGlobalUILogic
    restoreInitialAuthSession: () => Promise<void>
    shouldDeferBootBundleUntilSearchSettled: boolean
    demoMode: DemoModeConfig | null
    anonymousLandingDemo: boolean
    initialLocationSearch: string
}): Promise<void> {
    const {
        bgServices,
        modules,
        globalLogic,
        restoreInitialAuthSession,
        shouldDeferBootBundleUntilSearchSettled,
        demoMode,
        anonymousLandingDemo,
        initialLocationSearch,
    } = params

    if (shouldDeferBootBundleUntilSearchSettled) {
        // Validate the stored session against the auth server only after
        // the initial dashboard search settles so it does not compete with
        // first-results requests. Local getCurrentUser() still reads and
        // refreshes an expired token immediately.
        void globalLogic
            .whenDeferredBootReleased()
            .then(() => restoreInitialAuthSession())
    } else {
        await restoreInitialAuthSession()
    }

    // Explicitly trigger initial initialization just in case
    // onAuthStateChanged is delayed.
    let initialUser = null
    try {
        initialUser = await timeDashboardLoad('auth:get-current-user', () =>
            bgServices.auth.getCurrentUser(),
        )
    } catch (error) {
        console.error(
            'Failed to read current auth user during web bootstrap',
            error,
        )
    }
    await timeDashboardLoad(
        `background-modules:initialize:${initialUser?.uid ?? 'anonymous'}`,
        () => initializeModules(modules, initialUser?.uid ?? null),
    )

    const signedInCookie =
        !import.meta.env.VITE_IS_WEB_APP ||
        demoMode ||
        anonymousLandingDemo ||
        isMobileDashboardWebView() ||
        isObsidianHostedDashboard(initialLocationSearch)
            ? null
            : new SignedInCookieStorage(document)
    let lastObservedUserId = initialUser?.uid ?? null
    bgServices.auth.onAuthStateChanged(async (user) => {
        try {
            signedInCookie?.setSignedIn(user != null && !user.isAnonymous)
        } catch (error) {
            bgServices.errorHandling.captureError(error, {
                context: 'web-platform-setup:signed-in-cookie',
                errorClass: 'yellow',
            })
        }
        const nextUserId = user?.uid ?? null

        if (nextUserId === lastObservedUserId) {
            return
        }

        lastObservedUserId = nextUserId
        await timeDashboardLoad(
            `background-modules:reinitialize:${nextUserId ?? 'anonymous'}`,
            () => initializeModules(modules, nextUserId),
        )
    })
}
