export const MOBILE_SHARE_REQUEST_MESSAGE_TYPE = 'MEMEX_MOBILE_SHARE_REQUEST'
export const MOBILE_SHARE_RESULT_EVENT_TYPE = 'memex-mobile-share-result'

export type MobileShareResultStatus = 'shared' | 'dismissed' | 'error'

export interface MobileShareBridgeRequest {
    type: typeof MOBILE_SHARE_REQUEST_MESSAGE_TYPE
    requestId: string
    source: string
    title?: string
    text?: string
    url?: string
}

export interface MobileShareBridgeResult {
    requestId: string
    source: string
    status: MobileShareResultStatus
    activityType?: string
    error?: string
}

export function parseMobileShareBridgeRequest(
    rawData: string,
): MobileShareBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            requestId?: string
            source?: string
            title?: string
            text?: string
            url?: string
        }

        const title =
            typeof parsed.title === 'string' && parsed.title.length > 0
                ? parsed.title
                : undefined
        const text =
            typeof parsed.text === 'string' && parsed.text.length > 0
                ? parsed.text
                : undefined
        const url =
            typeof parsed.url === 'string' && parsed.url.length > 0
                ? parsed.url
                : undefined

        if (
            parsed.type !== MOBILE_SHARE_REQUEST_MESSAGE_TYPE ||
            typeof parsed.requestId !== 'string' ||
            parsed.requestId.length === 0 ||
            typeof parsed.source !== 'string' ||
            parsed.source.length === 0 ||
            (title == null && text == null && url == null)
        ) {
            return null
        }

        return {
            type: parsed.type,
            requestId: parsed.requestId,
            source: parsed.source,
            title,
            text,
            url,
        }
    } catch {
        return null
    }
}
