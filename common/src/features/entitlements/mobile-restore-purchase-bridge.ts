import type { RestorePurchaseOutcome } from './types'

export const MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_RESTORE_PURCHASE_REQUEST'
export const MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE =
    'memex-mobile-restore-purchase-result'

export interface MobileRestorePurchaseBridgeRequest {
    type: typeof MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE
    requestId: string
    source: string
}

export interface MobileRestorePurchaseBridgeResult {
    requestId: string
    source: string
    outcome: RestorePurchaseOutcome | 'error'
    error?: string
}

export function parseMobileRestorePurchaseBridgeRequest(
    rawData: string,
): MobileRestorePurchaseBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            requestId?: string
            source?: string
        }

        if (
            parsed.type !== MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE ||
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
        }
    } catch {
        return null
    }
}
