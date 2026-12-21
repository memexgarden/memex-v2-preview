export const MOBILE_OAUTH_CALLBACK_ROUTE_QUERY_PARAM = 'oauthCallbackUrl'

function parsePotentialMobileAppUrl(value: string): URL | null {
    if (!value) {
        return null
    }

    try {
        return value.includes('://')
            ? new URL(value)
            : new URL(value, 'memex://')
    } catch {
        return null
    }
}

export function extractOAuthCallbackUrl(value: string): string | null {
    const isAbsoluteUrl = value.includes('://')
    const parsed = parsePotentialMobileAppUrl(value)
    if (!parsed) {
        return null
    }

    const normalizedPath = parsed.pathname.replace(/\/+$/, '')
    const isHostStyleCallback =
        parsed.protocol === 'memex:' &&
        parsed.hostname === 'auth' &&
        normalizedPath === '/callback'
    const isPathStyleCallback =
        normalizedPath === '/auth/callback' ||
        normalizedPath === '/--/auth/callback'

    if (!isHostStyleCallback && !isPathStyleCallback) {
        return null
    }

    return isHostStyleCallback
        ? parsed.toString()
        : isAbsoluteUrl
          ? parsed.toString()
          : `memex://auth/callback${parsed.search}${parsed.hash}`
}

export function rewriteSystemPathForOAuthCallback(path: string): string | null {
    const callbackUrl = extractOAuthCallbackUrl(path)
    if (!callbackUrl) {
        return null
    }

    return `/?${MOBILE_OAUTH_CALLBACK_ROUTE_QUERY_PARAM}=${encodeURIComponent(
        callbackUrl,
    )}`
}

export function isMatchingOAuthCallbackUrl(
    candidateUrl: string,
    callbackUrl: string,
): boolean {
    try {
        const candidate = new URL(candidateUrl)
        const callback = new URL(callbackUrl)
        const candidatePath = candidate.pathname.replace(/\/+$/, '')
        const callbackPath = callback.pathname.replace(/\/+$/, '')

        return (
            candidate.protocol === callback.protocol &&
            candidate.hostname === callback.hostname &&
            candidatePath === callbackPath
        )
    } catch {
        return (
            candidateUrl === callbackUrl ||
            candidateUrl.startsWith(`${callbackUrl}?`) ||
            candidateUrl.startsWith(`${callbackUrl}#`)
        )
    }
}

export function resolveOAuthCallbackParam(params: {
    rawValue?: string
    expectedCallbackUrl: string
    lastHandledCallbackUrl?: string | null
}): string | null {
    const callbackUrl = params.rawValue?.trim()

    if (!callbackUrl || callbackUrl === params.lastHandledCallbackUrl) {
        return null
    }

    return isMatchingOAuthCallbackUrl(callbackUrl, params.expectedCallbackUrl)
        ? callbackUrl
        : null
}

export function resolveInitialMobileWebViewUrl(params: {
    defaultUrl: string
    rawOAuthCallbackUrl?: string
    expectedCallbackUrl: string
    buildCompletionUrl: (callbackUrl: string) => string
}): string {
    const callbackUrl = resolveOAuthCallbackParam({
        rawValue: params.rawOAuthCallbackUrl,
        expectedCallbackUrl: params.expectedCallbackUrl,
    })

    return callbackUrl
        ? params.buildCompletionUrl(callbackUrl)
        : params.defaultUrl
}
