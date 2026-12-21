import type { AuthSessionPayload } from './types'

export interface MemexAuthTokens {
    access_token: string
    refresh_token: string
    expires_at?: number
    token_type?: string
    provider_token?: string | null
    provider_refresh_token?: string | null
}

export function toAuthSessionPayload(
    session: MemexAuthTokens,
): AuthSessionPayload {
    return {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt: session.expires_at ?? null,
        tokenType: session.token_type ?? null,
        providerToken: session.provider_token ?? null,
        providerRefreshToken: session.provider_refresh_token ?? null,
    }
}
