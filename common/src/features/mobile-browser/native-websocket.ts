export const MOBILE_NATIVE_WEBSOCKET_REQUEST =
    'MEMEX_MOBILE_NATIVE_WEBSOCKET_REQUEST'
export const MOBILE_NATIVE_WEBSOCKET_EVENT =
    'MEMEX_MOBILE_NATIVE_WEBSOCKET_EVENT'

export type MobileWebSocketData = {
    data: string
    encoding: 'text' | 'base64'
}

export type MobileNativeWebSocketRequest = {
    type: typeof MOBILE_NATIVE_WEBSOCKET_REQUEST
    socketId: string
} & (
    | { action: 'open'; url: string }
    | ({ action: 'send' } & MobileWebSocketData)
    | { action: 'close'; code?: number; reason?: string }
)

export type MobileWebSocketEvent =
    | { event: 'open'; protocol: string }
    | ({ event: 'message' } & MobileWebSocketData)
    | { event: 'error'; message: string }
    | { event: 'close'; code: number; reason: string; wasClean: boolean }

export type MobileNativeWebSocketEvent = MobileWebSocketEvent & {
    type: typeof MOBILE_NATIVE_WEBSOCKET_EVENT
    socketId: string
}

export function parseMobileNativeWebSocketRequest(
    value: unknown,
): MobileNativeWebSocketRequest | null {
    if (
        !value ||
        typeof value !== 'object' ||
        !('type' in value) ||
        value.type !== MOBILE_NATIVE_WEBSOCKET_REQUEST ||
        !('socketId' in value) ||
        typeof value.socketId !== 'string' ||
        !value.socketId ||
        !('action' in value)
    )
        return null

    const base = {
        type: MOBILE_NATIVE_WEBSOCKET_REQUEST,
        socketId: value.socketId,
    } as const
    if (
        value.action === 'open' &&
        'url' in value &&
        typeof value.url === 'string'
    ) {
        return { ...base, action: 'open', url: value.url }
    }
    if (
        value.action === 'send' &&
        'data' in value &&
        typeof value.data === 'string' &&
        'encoding' in value &&
        (value.encoding === 'text' || value.encoding === 'base64')
    ) {
        return {
            ...base,
            action: 'send',
            data: value.data,
            encoding: value.encoding,
        }
    }
    if (value.action === 'close') {
        const code = 'code' in value ? value.code : undefined
        const reason = 'reason' in value ? value.reason : undefined
        if (
            code !== undefined &&
            (typeof code !== 'number' ||
                !(
                    code === 1000 ||
                    (Number.isInteger(code) && code >= 3000 && code <= 4999)
                ))
        )
            return null
        if (reason !== undefined && typeof reason !== 'string') return null
        return { ...base, action: 'close', code, reason }
    }
    return null
}

export function parseMobileNativeWebSocketEvent(
    value: unknown,
): MobileNativeWebSocketEvent | null {
    if (
        !value ||
        typeof value !== 'object' ||
        !('type' in value) ||
        value.type !== MOBILE_NATIVE_WEBSOCKET_EVENT ||
        !('socketId' in value) ||
        typeof value.socketId !== 'string' ||
        !('event' in value)
    )
        return null

    const base = {
        type: MOBILE_NATIVE_WEBSOCKET_EVENT,
        socketId: value.socketId,
    } as const
    if (
        value.event === 'open' &&
        'protocol' in value &&
        typeof value.protocol === 'string'
    ) {
        return { ...base, event: 'open', protocol: value.protocol }
    }
    if (
        value.event === 'message' &&
        'data' in value &&
        typeof value.data === 'string' &&
        'encoding' in value &&
        (value.encoding === 'text' || value.encoding === 'base64')
    ) {
        return {
            ...base,
            event: 'message',
            data: value.data,
            encoding: value.encoding,
        }
    }
    if (
        value.event === 'error' &&
        'message' in value &&
        typeof value.message === 'string'
    ) {
        return { ...base, event: 'error', message: value.message }
    }
    if (
        value.event === 'close' &&
        'code' in value &&
        typeof value.code === 'number' &&
        'reason' in value &&
        typeof value.reason === 'string' &&
        'wasClean' in value &&
        typeof value.wasClean === 'boolean'
    ) {
        return {
            ...base,
            event: 'close',
            code: value.code,
            reason: value.reason,
            wasClean: value.wasClean,
        }
    }
    return null
}
