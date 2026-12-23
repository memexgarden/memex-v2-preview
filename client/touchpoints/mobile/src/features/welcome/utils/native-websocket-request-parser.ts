import {
  MOBILE_NATIVE_WEBSOCKET_REQUEST,
  type MobileNativeWebSocketRequest,
} from "@app/common/features/mobile-browser/services/types";

export function parseMobileNativeWebSocketRequest(
  value: unknown,
): MobileNativeWebSocketRequest | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("type" in value) ||
    value.type !== MOBILE_NATIVE_WEBSOCKET_REQUEST ||
    !("socketId" in value) ||
    typeof value.socketId !== "string" ||
    !value.socketId ||
    !("action" in value)
  )
    return null;

  const base = {
    type: MOBILE_NATIVE_WEBSOCKET_REQUEST,
    socketId: value.socketId,
  } as const;
  if (
    value.action === "open" &&
    "url" in value &&
    typeof value.url === "string"
  ) {
    return { ...base, action: "open", url: value.url };
  }
  if (
    value.action === "send" &&
    "data" in value &&
    typeof value.data === "string" &&
    "encoding" in value &&
    (value.encoding === "text" || value.encoding === "base64")
  ) {
    return {
      ...base,
      action: "send",
      data: value.data,
      encoding: value.encoding,
    };
  }
  if (value.action === "close") {
    const code = "code" in value ? value.code : undefined;
    const reason = "reason" in value ? value.reason : undefined;
    if (
      code !== undefined &&
      (typeof code !== "number" ||
        !(
          code === 1000 ||
          (Number.isInteger(code) && code >= 3000 && code <= 4999)
        ))
    )
      return null;
    if (reason !== undefined && typeof reason !== "string") return null;
    return { ...base, action: "close", code, reason };
  }
  return null;
}
