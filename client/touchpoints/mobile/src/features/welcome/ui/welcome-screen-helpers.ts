import type { MobileOAuthBridgeResult } from '@app/common/features/auth/mobile-oauth-bridge'
import { OAuthTwoFactorRequired } from '@app/common/features/auth'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import {
    MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
    MOBILE_PAGE_HELPER_ALLOWED_MESSAGE_TYPES,
} from '@app/common/features/mobile-browser/page-bridge-protocol'
import type { MobileWebViewBridgeMessage } from './mobile-webview-bridge'

export const INVALID_NATIVE_AUTH_SESSION_REASONS = new Set([
    'sidebar-runtime-invalid-auth-session',
    'native-auth-session-backend-mismatch',
])
export const POST_AUTH_SESSION_SETTLE_MS = 15_000
const MOBILE_NATIVE_SHARE_SAVE_TOKEN_REFRESH_WINDOW_SECONDS = 60
export const MAIN_WEBVIEW_READY_FALLBACK_TIMEOUT_MS = 5_000
export const MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE =
    'The page tools failed to load. Go back and open the page again.'
/** Page helper messages held while the sidebar view is not ready yet. */
export const MOBILE_SIDEBAR_QUEUE_MAX_MESSAGES = 200
export const MOBILE_SIDEBAR_QUEUE_MAX_LENGTH =
    2 * MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH
/** Chunk requests one website view document may have open at once. */
export const CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX = 4
/** Error reports from the website view that reach error tracking per minute. */
export const CHILD_ERROR_REPORTS_PER_MINUTE = 10

export const createMobileDocumentKey = (): string =>
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export const isAllowedPageHelperMessage = (
    message: MobileWebViewBridgeMessage,
): boolean =>
    (MOBILE_PAGE_HELPER_ALLOWED_MESSAGE_TYPES as readonly string[]).includes(
        message.type,
    )

export function nativeOAuthFailure(
    error: unknown,
): Pick<MobileOAuthBridgeResult, 'error' | 'challenge'> {
    if (error instanceof OAuthTwoFactorRequired)
        return { challenge: error.challenge }
    return { error: error instanceof Error ? error.message : 'Sign-in failed' }
}

export const shouldRefreshNativeAuthSessionBeforeSave = (
    session: AuthSessionPayload,
): boolean => {
    if (session.expiresAt == null) {
        return true
    }

    const expiresInSeconds = session.expiresAt - Date.now() / 1000
    return (
        expiresInSeconds <=
        MOBILE_NATIVE_SHARE_SAVE_TOKEN_REFRESH_WINDOW_SECONDS
    )
}
