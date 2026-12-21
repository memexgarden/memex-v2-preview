import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import { buildAuthRedirectPath } from '@/features/auth/utils/post-auth-path'
import type { TwitterBotDashboardViewerState } from '@/features/twitter-bot/utils/dashboard-viewer'
import { getMemexUrl } from '@/utils/memex-url-utils'

export const BROWSER_EXTENSION_DOWNLOAD_URL =
    'https://chromewebstore.google.com/detail/memex/jafcdndekgfbdajgmkiogbjackacckdp'
const IOS_APP_STORE_URL = 'https://apps.apple.com/us/app/memex-go/id6759632078'
const ANDROID_PLAY_STORE_URL =
    'https://play.google.com/store/apps/details?id=garden.memex.mobile'

export type SearchPreviewPromoId =
    | 'claim-twitter-account'
    | 'install-capture-apps'

export function getSearchPreviewPromoIds(params: {
    displayContext?: 'overlay-select' | 'dashboard' | 'sidebar'
    twitterBotDashboardViewer: TwitterBotDashboardViewerState
    hasExtensionInstalled?: boolean
}): SearchPreviewPromoId[] {
    if (
        params.displayContext !== 'dashboard' ||
        params.twitterBotDashboardViewer.status !== 'active'
    ) {
        return []
    }

    const promos: SearchPreviewPromoId[] = ['claim-twitter-account']

    if (params.hasExtensionInstalled !== true) {
        promos.push('install-capture-apps')
    }

    return promos
}

export function getDefaultHasExtensionInstalled(): boolean {
    return hasMemexExtensionInjection()
}

export function buildTwitterClaimOAuthRedirectUrl(search: string): string {
    return getMemexUrl(
        buildAuthRedirectPath({
            pathname: '/dashboard',
            search,
        }),
    )
}

export function buildMobileAppPromoUrl(platform: 'ios' | 'android'): string {
    return platform === 'ios' ? IOS_APP_STORE_URL : ANDROID_PLAY_STORE_URL
}
