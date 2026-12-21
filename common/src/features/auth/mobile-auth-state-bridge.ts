export const MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE =
    'MEMEX_MOBILE_AUTH_STATE_SYNC'

export interface MobileAuthStateSyncBridgeRequest {
    type: typeof MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE
    hasAuthSession: boolean
    userId?: string
    remainingUsageBalanceMicros?: number
}

export function parseMobileAuthStateSyncBridgeRequest(
    rawData: string,
): MobileAuthStateSyncBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            hasAuthSession?: unknown
            userId?: unknown
            remainingUsageBalanceMicros?: unknown
        }

        if (
            parsed.type !== MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE ||
            typeof parsed.hasAuthSession !== 'boolean'
        ) {
            return null
        }

        return {
            type: parsed.type,
            hasAuthSession: parsed.hasAuthSession,
            userId:
                typeof parsed.userId === 'string' && parsed.userId.length > 0
                    ? parsed.userId
                    : undefined,
            remainingUsageBalanceMicros:
                typeof parsed.remainingUsageBalanceMicros === 'number' &&
                Number.isFinite(parsed.remainingUsageBalanceMicros)
                    ? parsed.remainingUsageBalanceMicros
                    : undefined,
        }
    } catch {
        return null
    }
}
