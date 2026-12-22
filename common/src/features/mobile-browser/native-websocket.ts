import {
  MOBILE_NATIVE_WEBSOCKET_EVENT,
  type MobileNativeWebSocketEvent,
} from "./services/types";

export {
  MOBILE_NATIVE_WEBSOCKET_EVENT,
  MOBILE_NATIVE_WEBSOCKET_REQUEST,
  type MobileNativeWebSocketEvent,
  type MobileNativeWebSocketRequest,
  type MobileWebSocketData,
  type MobileWebSocketEvent,
} from "./services/types";

export function parseMobileNativeWebSocketEvent(
  value: unknown,
): MobileNativeWebSocketEvent | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("type" in value) ||
    value.type !== MOBILE_NATIVE_WEBSOCKET_EVENT ||
    !("socketId" in value) ||
    typeof value.socketId !== "string" ||
    !("event" in value)
  )
    return null;

  const base = {
    type: MOBILE_NATIVE_WEBSOCKET_EVENT,
    socketId: value.socketId,
  } as const;
  if (
    value.event === "open" &&
    "protocol" in value &&
    typeof value.protocol === "string"
  ) {
    return { ...base, event: "open", protocol: value.protocol };
  }
  if (
    value.event === "message" &&
    "data" in value &&
    typeof value.data === "string" &&
    "encoding" in value &&
    (value.encoding === "text" || value.encoding === "base64")
  ) {
    return {
      ...base,
      event: "message",
      data: value.data,
      encoding: value.encoding,
    };
  }
  if (
    value.event === "error" &&
    "message" in value &&
    typeof value.message === "string"
  ) {
    return { ...base, event: "error", message: value.message };
  }
  if (
    value.event === "close" &&
    "code" in value &&
    typeof value.code === "number" &&
    "reason" in value &&
    typeof value.reason === "string" &&
    "wasClean" in value &&
    typeof value.wasClean === "boolean"
  ) {
    return {
      ...base,
      event: "close",
      code: value.code,
      reason: value.reason,
      wasClean: value.wasClean,
    };
  }
  return null;
}
