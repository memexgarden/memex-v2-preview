export const MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_UPGRADE_REQUEST'
export const MOBILE_UPGRADE_RESULT_EVENT_TYPE = 'memex-mobile-upgrade-result'

export type MobileUpgradeResultStatus =
    | 'purchased'
    | 'restored'
    | 'cancelled'
    | 'error'

export interface MobileUpgradeBridgeRequest {
    type: typeof MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE
    requestId: string
    source: string
    userId?: string
}

export interface MobileUpgradeBridgeResult {
    requestId: string
    source: string
    status: MobileUpgradeResultStatus
    error?: string
}

export function parseMobileUpgradeBridgeRequest(
    rawData: string,
): MobileUpgradeBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            requestId?: string
            source?: string
            userId?: string
        }

        if (
            parsed.type !== MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE ||
            typeof parsed.requestId !== 'string' ||
            parsed.requestId.length === 0 ||
            typeof parsed.source !== 'string' ||
            parsed.source.length === 0
        ) {
            return null
        }

        return {
            type: parsed.type,
            requestId: parsed.requestId,
            source: parsed.source,
            userId:
                typeof parsed.userId === 'string' && parsed.userId.length > 0
                    ? parsed.userId
                    : undefined,
        }
    } catch {
        return null
    }
}
