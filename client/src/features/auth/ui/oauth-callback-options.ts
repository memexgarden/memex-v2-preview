import type { OAuthProviderId } from '@app/common/features/auth/services/types'
import { getOAuthScopesForProvider } from '@/features/auth/services/oauth-scopes'
import { isLocalMemexHostname } from '@/utils/memex-url-utils'

export function getOAuthOptions({
    providerId,
    authUrl,
    requestedRedirect,
    isWebApp,
}: {
    providerId: OAuthProviderId
    authUrl: string
    requestedRedirect: string | undefined
    isWebApp: boolean
}) {
    const callback = new URL(authUrl)
    const webUrl =
        typeof window !== 'undefined' &&
        isWebApp &&
        (window.location.protocol === 'https:' ||
            window.location.protocol === 'http:')
            ? window.location.href
            : undefined
    const returnUrl = requestedRedirect || webUrl
    if (returnUrl) {
        const route = new URL(returnUrl, callback)
        if (
            (route.protocol === 'http:' || route.protocol === 'https:') &&
            isLocalMemexHostname(route.hostname)
        ) {
            callback.protocol = route.protocol
            callback.host = route.host
        }
        callback.pathname = route.pathname
        callback.search = route.search
    }
    const scopes = getOAuthScopesForProvider(providerId)
    return { redirectTo: callback.href, ...(scopes ? { scopes } : {}) }
}
