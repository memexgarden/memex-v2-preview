import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@/features/core/utils/mobile-oauth-callback-url'

export function getMobileQueryParams(search: string): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()
    for (const key of [
        'mobilePreview',
        'mobilePlatform',
        MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
    ]) {
        const value = currentParams.get(key)
        if (value != null) {
            preservedParams.set(key, value)
        }
    }
    const queryString = preservedParams.toString()
    return queryString.length > 0 ? `?${queryString}` : ''
}

export function isDashboardOnMobileAppDisplay(params: {
    isMobileAppWebView: boolean
}): boolean {
    return params.isMobileAppWebView
}
