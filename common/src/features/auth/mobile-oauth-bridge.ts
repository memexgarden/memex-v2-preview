import type { AuthSessionPayload, OAuthProviderId } from './services/types'

export const MOBILE_OAUTH_REQUEST_MESSAGE_TYPE = 'MEMEX_MOBILE_OAUTH_REQUEST'
export const MOBILE_OAUTH_RESUME_MESSAGE_TYPE = 'MEMEX_MOBILE_OAUTH_RESUME'
export const MOBILE_OAUTH_RESULT_EVENT_TYPE = 'memex-mobile-oauth-result'
export const MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM = 'mobileOauthCallbackUrl'

export type SupportedMobileOAuthProvider = Extract<
    OAuthProviderId,
    'apple' | 'google' | 'twitter'
>

export interface MobileOAuthBridgeRequest {
    type: typeof MOBILE_OAUTH_REQUEST_MESSAGE_TYPE
    provider: SupportedMobileOAuthProvider
    requestId: string
    returnUrl: string
    scopes?: string
    linkAccessToken?: string
}

export interface MobileOAuthBridgeResult {
    requestId: string
    provider: SupportedMobileOAuthProvider
    callbackUrl?: string
    session?: AuthSessionPayload
    challenge?: string
    resumed?: boolean
    error?: string
}

export function parseMobileOAuthBridgeRequest(
    rawData: string,
):
    | MobileOAuthBridgeRequest
    | { type: typeof MOBILE_OAUTH_RESUME_MESSAGE_TYPE }
    | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            provider?: string
            requestId?: string
            returnUrl?: string
            scopes?: string
            linkAccessToken?: string
        }

        if (parsed?.type === MOBILE_OAUTH_RESUME_MESSAGE_TYPE) {
            return { type: MOBILE_OAUTH_RESUME_MESSAGE_TYPE }
        }
        if (
            parsed.type !== MOBILE_OAUTH_REQUEST_MESSAGE_TYPE ||
            (parsed.provider !== 'apple' &&
                parsed.provider !== 'google' &&
                parsed.provider !== 'twitter') ||
            typeof parsed.requestId !== 'string' ||
            parsed.requestId.length === 0 ||
            typeof parsed.returnUrl !== 'string' ||
            parsed.returnUrl.length === 0
        ) {
            return null
        }

        return {
            type: parsed.type,
            provider: parsed.provider,
            requestId: parsed.requestId,
            returnUrl: parsed.returnUrl,
            linkAccessToken:
                typeof parsed.linkAccessToken === 'string'
                    ? parsed.linkAccessToken
                    : undefined,
            scopes:
                typeof parsed.scopes === 'string' && parsed.scopes.length > 0
                    ? parsed.scopes
                    : undefined,
        }
    } catch {
        return null
    }
}
