import {
    arrayBufferToBase64,
    base64ToBytes,
} from '@app/common/utils/blob-utils'
import type {
    MobileWebSocketData,
    MobileWebSocketEvent,
} from '@/features/mobile-browser/native-websocket'

export interface NativeWebSocketConnection {
    send(data: MobileWebSocketData): void
    close(code?: number, reason?: string): void
}

export interface NativeWebSocketServiceInterface {
    open(
        url: string,
        onEvent: (event: MobileWebSocketEvent) => void,
    ): NativeWebSocketConnection
}

export class NativeWebSocketService implements NativeWebSocketServiceInterface {
    open(
        url: string,
        onEvent: (event: MobileWebSocketEvent) => void,
    ): NativeWebSocketConnection {
        const socket = new WebSocket(url)
        socket.binaryType = 'arraybuffer'
        socket.onopen = () =>
            onEvent({ event: 'open', protocol: socket.protocol })
        socket.onmessage = (event) => {
            onEvent(
                typeof event.data === 'string'
                    ? { event: 'message', data: event.data, encoding: 'text' }
                    : {
                          event: 'message',
                          data: arrayBufferToBase64(event.data),
                          encoding: 'base64',
                      },
            )
        }
        socket.onerror = () =>
            onEvent({
                event: 'error',
                message: 'Native WebSocket connection failed',
            })
        socket.onclose = (event) =>
            onEvent({
                event: 'close',
                code: event.code,
                reason: event.reason,
                wasClean: event.wasClean,
            })
        return {
            send: (payload) =>
                socket.send(
                    payload.encoding === 'text'
                        ? payload.data
                        : base64ToBytes(payload.data),
                ),
            close: (code, reason) => socket.close(code, reason),
        }
    }
}
