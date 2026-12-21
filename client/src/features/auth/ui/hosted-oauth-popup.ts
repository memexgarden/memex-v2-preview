import type { AuthSessionPayload } from '@app/common/features/auth/services/types'

export interface HostedOAuthTokenMessage {
    type: 'MEMEX_AUTH_TOKEN'
    requestId: string
    session: AuthSessionPayload
}

/**
 * A dashboard URL with this parameter starts an X link from that page, so the
 * web auth client stores the sign-in and later takes its callback.
 */
export const X_LINK_START_QUERY_PARAM = 'startXLink'

/** The dashboard page that relays the linked session to the opener. */
export function buildXLinkAuthRelayUrl(
    dashboardUrl: string,
    requestId: string,
): string {
    const relayUrl = new URL(dashboardUrl)
    relayUrl.search = ''
    relayUrl.hash = ''
    relayUrl.searchParams.set('mode', 'auth')
    relayUrl.searchParams.set('requestId', requestId)
    return relayUrl.toString()
}

export function notifyHostedOAuthOpener(
    browserWindow: Window,
    message: HostedOAuthTokenMessage,
): void {
    const opener = browserWindow.opener as Window | null
    if (!opener) return
    opener.postMessage(message, browserWindow.location.origin)
    const extensionId =
        import.meta.env.VITE_EXTENSION_ID || 'jafcdndekgfbdajgmkiogbjackacckdp'
    if (/^[a-p]{32}$/.test(extensionId)) {
        opener.postMessage(message, `chrome-extension://${extensionId}`)
    }
}

export function isTrustedHostedOAuthTokenMessage(params: {
    origin: string
    source: unknown
    data: unknown
    expectedOrigin: string
    expectedSource: unknown
    expectedRequestId: string
}): params is typeof params & { data: HostedOAuthTokenMessage } {
    if (
        params.origin !== params.expectedOrigin ||
        params.source !== params.expectedSource ||
        !isRecord(params.data)
    ) {
        return false
    }

    return (
        params.data.type === 'MEMEX_AUTH_TOKEN' &&
        params.data.requestId === params.expectedRequestId &&
        isRecord(params.data.session)
    )
}

export function replaceHostedOAuthPopup<T extends { close(): void }>(params: {
    current: T | null
    next: T
}): T {
    params.current?.close()
    return params.next
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}
