import { DASHBOARD_PATH } from '@/features/app-entry-points/paths'
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@/features/auth/ui/mobile-oauth-bridge'

// Query parameters of flows that set up their own session, share payload, or
// scope: auth callbacks and relays, Obsidian and MCP hosts, demos, shared
// links, and mobile share payloads. The boot stays out of their timing.
const DASHBOARD_BOOT_SKIP_QUERY_PARAMS = [
    'code',
    'error',
    'error_description',
    'requestId',
    'host',
    'mcpApp',
    'demo',
    'landingDemo',
    'shared',
    'sharedInvite',
    'sharedResourceId',
    'dataUrl',
    'mobile_share_nonce',
]

// Benign shell presentation / bridge query params carried by the native mobile
// WebView URL that do not change the dashboard's initial route or search scope.
const PLAIN_DASHBOARD_BOOT_QUERY_PARAMS = new Set([
    'mobilePreview',
    'mobilePlatform',
    'mobileApp',
    MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
])

/**
 * Whether `search` carries no route/filter/flow overrides beyond the mobile
 * shell's presentation and bridge parameters.
 */
export function isPlainDashboardBootSearch(search: string): boolean {
    if (search === '' || search === '?') {
        return true
    }
    const params = new URLSearchParams(search)
    for (const key of params.keys()) {
        if (!PLAIN_DASHBOARD_BOOT_QUERY_PARAMS.has(key)) {
            return false
        }
    }
    return true
}

/**
 * Whether the dashboard boot script may send the signed-in user's first
 * requests before the app has loaded.
 */
export function shouldRunDashboardBoot(
    location: Pick<Location, 'pathname' | 'search' | 'hash'>,
): boolean {
    const normalizedPathname = location.pathname.trim().replace(/\/+$/, '')
    if (
        normalizedPathname !== DASHBOARD_PATH &&
        !normalizedPathname.startsWith(`${DASHBOARD_PATH}/`)
    ) {
        return false
    }

    const params = new URLSearchParams(location.search)
    if (DASHBOARD_BOOT_SKIP_QUERY_PARAMS.some((param) => params.has(param))) {
        return false
    }

    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''))
    return !hashParams.has('access_token') && !hashParams.has('error')
}
