import {
    MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE,
    type MobileNativeAssetFetchRequestMessage,
    type MobileNativeAssetFetchResponseMessage,
    type MobileNativeFetchRequestMessage,
    type MobileNativeFetchResponseMessage,
} from './mobile-browser-messages'

type ParsedNativeFetchCandidate = {
    type?: string
    requestId?: unknown
    url?: unknown
    method?: unknown
    headers?: unknown
    body?: unknown
    status?: unknown
    statusText?: unknown
    dataUri?: unknown
    error?: unknown
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}

export function parseMobileNativeFetchMessage(
    parsed: ParsedNativeFetchCandidate,
):
    | MobileNativeFetchRequestMessage
    | MobileNativeAssetFetchRequestMessage
    | MobileNativeAssetFetchResponseMessage
    | MobileNativeFetchResponseMessage
    | null {
    if (
        parsed.type === MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE &&
        typeof parsed.requestId === 'string' &&
        parsed.requestId.length > 0 &&
        typeof parsed.url === 'string' &&
        parsed.url.length > 0 &&
        typeof parsed.method === 'string' &&
        parsed.method.length > 0 &&
        parsed.headers != null &&
        typeof parsed.headers === 'object' &&
        !Array.isArray(parsed.headers) &&
        Object.entries(parsed.headers).every(
            ([key, value]) =>
                typeof key === 'string' && typeof value === 'string',
        ) &&
        (parsed.body == null || typeof parsed.body === 'string')
    ) {
        return {
            type: parsed.type,
            requestId: parsed.requestId,
            url: parsed.url,
            method: parsed.method,
            headers: parsed.headers as Record<string, string>,
            body: typeof parsed.body === 'string' ? parsed.body : undefined,
        }
    }

    if (
        parsed.type === MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE &&
        isNonEmptyString(parsed.requestId) &&
        isNonEmptyString(parsed.url)
    ) {
        return {
            type: parsed.type,
            requestId: parsed.requestId,
            url: parsed.url,
        }
    }

    if (
        parsed.type === MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE &&
        isNonEmptyString(parsed.requestId) &&
        (parsed.dataUri == null || typeof parsed.dataUri === 'string') &&
        (parsed.error == null || typeof parsed.error === 'string')
    ) {
        return {
            type: parsed.type,
            requestId: parsed.requestId,
            dataUri:
                typeof parsed.dataUri === 'string' ? parsed.dataUri : undefined,
            error: typeof parsed.error === 'string' ? parsed.error : undefined,
        }
    }

    if (
        parsed.type === MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE &&
        typeof parsed.requestId === 'string' &&
        parsed.requestId.length > 0 &&
        (parsed.status == null || typeof parsed.status === 'number') &&
        (parsed.statusText == null || typeof parsed.statusText === 'string') &&
        (parsed.headers == null ||
            (typeof parsed.headers === 'object' &&
                !Array.isArray(parsed.headers) &&
                Object.entries(parsed.headers).every(
                    ([key, value]) =>
                        typeof key === 'string' && typeof value === 'string',
                ))) &&
        (parsed.body == null || typeof parsed.body === 'string') &&
        (parsed.error == null || typeof parsed.error === 'string')
    ) {
        return {
            type: parsed.type,
            requestId: parsed.requestId,
            status:
                typeof parsed.status === 'number' ? parsed.status : undefined,
            statusText:
                typeof parsed.statusText === 'string'
                    ? parsed.statusText
                    : undefined,
            headers: parsed.headers as Record<string, string> | undefined,
            body: typeof parsed.body === 'string' ? parsed.body : undefined,
            error: typeof parsed.error === 'string' ? parsed.error : undefined,
        }
    }

    return null
}
