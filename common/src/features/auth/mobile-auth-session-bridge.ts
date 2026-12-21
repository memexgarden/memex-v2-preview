import type { AuthSessionPayload } from './services/types'

export const MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE =
    'MEMEX_MOBILE_AUTH_SESSION_SYNC'
export const MOBILE_AUTH_REQUIRED_MESSAGE_TYPE = 'MEMEX_MOBILE_AUTH_REQUIRED'

export interface MobileAuthSessionSyncBridgeRequest {
    type: typeof MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE
    session: AuthSessionPayload | null
    reason?: string
}

export interface MobileAuthRequiredBridgeRequest {
    type: typeof MOBILE_AUTH_REQUIRED_MESSAGE_TYPE
    reason?: string
}

function isAuthSessionPayload(value: unknown): value is AuthSessionPayload {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<AuthSessionPayload>
    return (
        typeof candidate.accessToken === 'string' &&
        typeof candidate.refreshToken === 'string' &&
        (candidate.expiresAt == null ||
            typeof candidate.expiresAt === 'number') &&
        (candidate.tokenType == null ||
            typeof candidate.tokenType === 'string') &&
        (candidate.providerToken == null ||
            typeof candidate.providerToken === 'string') &&
        (candidate.providerRefreshToken == null ||
            typeof candidate.providerRefreshToken === 'string')
    )
}

export function parseMobileAuthSessionSyncBridgeRequest(
    rawData: string,
): MobileAuthSessionSyncBridgeRequest | MobileAuthRequiredBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            session?: unknown
            reason?: unknown
        }

        if (parsed.type === MOBILE_AUTH_REQUIRED_MESSAGE_TYPE) {
            return {
                type: parsed.type,
                reason:
                    typeof parsed.reason === 'string'
                        ? parsed.reason
                        : undefined,
            }
        }

        if (parsed.type !== MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
            return null
        }

        if (parsed.session == null) {
            return {
                type: parsed.type,
                session: null,
                reason:
                    typeof parsed.reason === 'string'
                        ? parsed.reason
                        : undefined,
            }
        }

        if (!isAuthSessionPayload(parsed.session)) {
            return null
        }

        return {
            type: parsed.type,
            session: parsed.session,
            reason:
                typeof parsed.reason === 'string' ? parsed.reason : undefined,
        }
    } catch {
        return null
    }
}
