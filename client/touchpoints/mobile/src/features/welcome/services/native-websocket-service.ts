import {
  arrayBufferToBase64,
  base64ToBytes,
} from "@app/common/features/core/utils/blob-utils";
import type { MobileWebSocketEvent } from "@app/common/features/mobile-browser/services/types";
import type {
  NativeWebSocketConnection,
  NativeWebSocketServiceInterface,
} from "./types";

export class NativeWebSocketService implements NativeWebSocketServiceInterface {
  open(
    url: string,
    onEvent: (event: MobileWebSocketEvent) => void,
  ): NativeWebSocketConnection {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => onEvent({ event: "open", protocol: socket.protocol });
    socket.onmessage = (event) => {
      onEvent(
        typeof event.data === "string"
          ? { event: "message", data: event.data, encoding: "text" }
          : {
              event: "message",
              data: arrayBufferToBase64(event.data),
              encoding: "base64",
            },
      );
    };
    socket.onerror = () =>
      onEvent({
        event: "error",
        message: "Native WebSocket connection failed",
      });
    socket.onclose = (event) =>
      onEvent({
        event: "close",
        code: event.code,
        reason: event.reason,
        wasClean: event.wasClean,
      });
    return {
      send: (payload) =>
        socket.send(
          payload.encoding === "text"
            ? payload.data
            : base64ToBytes(payload.data),
        ),
      close: (code, reason) => socket.close(code, reason),
    };
  }
}
