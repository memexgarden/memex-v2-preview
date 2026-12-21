import '@/features/core/ui/app.css'
import '@/features/ui-theme/fonts.css'
import { hasStoredSession } from '@/features/app-entry-points'
import { bootPrefetch } from '@/setup/boot-prefetch'
import {
    getFunctionsUrl,
    getApiUrl,
    getMemexWebRuntimeConfig,
} from '@/setup/api-url'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import {
    getCloudFunctionUrl,
    getPostgrestRpcUrl,
} from '@/features/cloud-functions/services/function-request'
import { CURRENT_USER_BOOT_BUNDLE_RPC } from '@app/common/features/users'
import { getDashboardRouteFromUrlPathname } from '@/features/dashboard/utils/dashboard-route-url'
import { scheduleAfterIdle } from '@/utils/schedule-after-idle'
import { shouldRunDashboardBoot } from './dashboard-boot-route'
import { applyStoredReaderNotesWidth } from '@/features/content-viewer/storage/reader-notes-width'
import { lazySearchResultCards } from '@/ui-scripts/lazy-ui-modules'
import {
    isSignUpProvider,
    SETUP_SIGN_IN_CHECK_PARAM,
} from '@/features/self-hosting/ui/sign-up-providers'

async function startDashboardBoot(href: string): Promise<void> {
    try {
        const apiUrl = getApiUrl()
        const urls = {
            userDataBundle: getPostgrestRpcUrl(
                apiUrl,
                CURRENT_USER_BOOT_BUNDLE_RPC,
            ),
            lexical_search_v2: getPostgrestRpcUrl(apiUrl, 'lexical_search_v2'),
            hybrid_search_v2: getPostgrestRpcUrl(apiUrl, 'hybrid_search_v2'),
            streamSearch: getCloudFunctionUrl(
                getFunctionsUrl(),
                'stream-search',
            ),
            currentUserSettings: getCloudFunctionUrl(
                getFunctionsUrl(),
                'get-current-user-settings',
            ),
            memex_get_current_user_settings: getPostgrestRpcUrl(
                apiUrl,
                'memex_get_current_user_settings',
            ),
            // The table URL; the boot script adds the sync's query.
            promptTemplates: new URL(
                '../user_prompt_templates',
                getPostgrestRpcUrl(apiUrl, CURRENT_USER_BOOT_BUNDLE_RPC),
            ).href,
        }
        bootPrefetch.trackForegroundRequests(Object.values(urls))
        const { runDashboardBoot } = await import('./dashboard-boot')
        await runDashboardBoot(href, urls)
    } catch (error) {
        bootPrefetch.reportFailure(error, 'dashboard-boot')
    } finally {
        bootPrefetch.close()
    }
}

/**
 * The Ask route's code and the chat view it renders. The dashboard imports
 * both lazily, one after the other; loading them here fetches them together.
 */
function preloadAskCode(): void {
    void Promise.all([
        import('@/features/dashboard/ui/routes/dashboard-ai-chat-route'),
        import('@/features/agent-chat/ui'),
    ]).catch((error) => bootPrefetch.reportFailure(error, 'ask-preload'))
}

const instance = getMemexWebRuntimeConfig()
const setupSignInProvider =
    typeof window !== 'undefined' &&
    window.location.pathname === '/auth' &&
    instance?.publicOrigin === window.location.origin &&
    instance.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
        ? new URLSearchParams(window.location.search).get(
              SETUP_SIGN_IN_CHECK_PARAM,
          )
        : null

if (isSignUpProvider(setupSignInProvider)) {
    void import('./features/get-started/ui/self-hosted-setup/verify-sign-in').then(
        ({ renderVerifySignIn }) => renderVerifySignIn(setupSignInProvider),
    )
} else if (typeof window !== 'undefined') {
    // Start RPCs and load the platform and dashboard in parallel with the app.
    if (shouldRunDashboardBoot(window.location) && hasStoredSession()) {
        void startDashboardBoot(window.location.href)
        const platform = import('./web-platform-setup')
        const dashboard = import('@/features/dashboard/ui')
        const isAskRoute =
            getDashboardRouteFromUrlPathname({
                pathname: window.location.pathname,
            }) === 'agent-chat'
        if (isAskRoute) {
            preloadAskCode()
        } else {
            void import('@/features/search/ui/search-container').catch(
                (error) => bootPrefetch.reportFailure(error, 'search-preload'),
            )
            void lazySearchResultCards
                .load()
                .catch((error) =>
                    bootPrefetch.reportFailure(error, 'result-cards-preload'),
                )
        }
        const boot = import('./frontend-app').then(({ preloadDashboardBoot }) =>
            preloadDashboardBoot({ platform, dashboard, isAskRoute }),
        )
        void Promise.all([platform, dashboard, boot])
            .then(([, , dashboardBoot]) => {
                // Other routes warm Ask after the dashboard's first frame, so
                // switching to it does not wait for its code.
                if (!isAskRoute && dashboardBoot != null) {
                    window.requestAnimationFrame(() =>
                        scheduleAfterIdle(preloadAskCode, 2_000),
                    )
                }
            })
            .catch((error) =>
                bootPrefetch.reportFailure(error, 'dashboard-preload'),
            )
    }
    // The reader's loading frame lays out its notes column at this width.
    applyStoredReaderNotesWidth(window)
    void import('./app-render')
}
