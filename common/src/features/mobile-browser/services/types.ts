export const MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_VIBRATION_REQUEST";

export type MobileVibrationPattern = number | number[];

export interface MobileVibrationRequestMessage {
  type: typeof MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE;
  pattern: MobileVibrationPattern;
}

export const MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE =
  "MEMEX_MOBILE_HOTKEY_DIAGNOSTIC";

export type MobileHotkeyDiagnosticStage =
  | "service-initialized"
  | "service-cleaned-up"
  | "binding-queued"
  | "binding-registered"
  | "shortcut-triggered"
  | "shortcut-emitted"
  | "tooltip-initialize-called"
  | "tooltip-initialized"
  | "tooltip-cleanup-called"
  | "tooltip-cleaned-up"
  | "tooltip-event-received"
  | "highlight-create-started"
  | "highlight-create-rejected"
  | "highlight-selector-created"
  | "annotation-save-started"
  | "annotation-save-completed";

export interface MobileHotkeyDiagnosticMessage {
  type: typeof MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE;
  stage: MobileHotkeyDiagnosticStage;
  runtimeId: string;
  bindingId?: string;
  traceId?: string;
  shortcutId?: string;
  shortcutCombo?: string;
  details?: Record<string, string | number | boolean | null>;
}

export const MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_NATIVE_FETCH_REQUEST";
export const MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE =
  "MEMEX_MOBILE_NATIVE_FETCH_RESPONSE";
export const MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_NATIVE_ASSET_FETCH_REQUEST";
export const MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE =
  "MEMEX_MOBILE_NATIVE_ASSET_FETCH_RESPONSE";

export interface MobileNativeFetchRequestMessage {
  type: typeof MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE;
  requestId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | null;
}

export interface MobileNativeFetchResponseMessage {
  type: typeof MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE;
  requestId: string;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: string | null;
  error?: string;
}

export interface MobileNativeAssetFetchRequestMessage {
  type: typeof MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE;
  requestId: string;
  url: string;
}

export interface MobileNativeAssetFetchResponseMessage {
  type: typeof MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE;
  requestId: string;
  dataUri?: string;
  error?: string;
}

export const MOBILE_NATIVE_WEBSOCKET_REQUEST =
  "MEMEX_MOBILE_NATIVE_WEBSOCKET_REQUEST";
export const MOBILE_NATIVE_WEBSOCKET_EVENT =
  "MEMEX_MOBILE_NATIVE_WEBSOCKET_EVENT";

export type MobileWebSocketData = {
  data: string;
  encoding: "text" | "base64";
};

export type MobileNativeWebSocketRequest = {
  type: typeof MOBILE_NATIVE_WEBSOCKET_REQUEST;
  socketId: string;
} & (
  | { action: "open"; url: string }
  | ({ action: "send" } & MobileWebSocketData)
  | { action: "close"; code?: number; reason?: string }
);

export type MobileWebSocketEvent =
  | { event: "open"; protocol: string }
  | ({ event: "message" } & MobileWebSocketData)
  | { event: "error"; message: string }
  | { event: "close"; code: number; reason: string; wasClean: boolean };

export type MobileNativeWebSocketEvent = MobileWebSocketEvent & {
  type: typeof MOBILE_NATIVE_WEBSOCKET_EVENT;
  socketId: string;
};
