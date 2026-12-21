/** The web page asks the mobile shell to switch instance; `origin: null` returns to the shell's default deployment. */
export const MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_SELECT_INSTANCE_REQUEST'
/** Window event the shell dispatches when a switch fails. A successful switch reloads the app instead. */
export const MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE =
    'memex-mobile-select-instance-result'

export interface MobileSelectInstanceBridgeRequest {
    type: typeof MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE
    requestId: string
    /** What the person typed (bare host or URL); the shell normalises and runs discovery. */
    origin: string | null
}

export interface MobileSelectInstanceBridgeResult {
    requestId: string
    error: string
}

export function parseMobileSelectInstanceBridgeRequest(
    rawData: string,
): MobileSelectInstanceBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as Partial<
            Record<keyof MobileSelectInstanceBridgeRequest, unknown>
        >
        if (
            parsed?.type !== MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE ||
            typeof parsed.requestId !== 'string' ||
            parsed.requestId.length === 0 ||
            (parsed.origin !== null &&
                (typeof parsed.origin !== 'string' ||
                    parsed.origin.trim().length === 0))
        ) {
            return null
        }
        return {
            type: MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
            requestId: parsed.requestId,
            origin: parsed.origin,
        }
    } catch {
        return null
    }
}
