export const MEMEX_PUBLIC_ENDPOINT_PATHS = {
  dashboard: "/dashboard",
  auth: "/auth",
  api: "/api",
  functions: "/api/v1/functions",
  authApi: "/api/v1/auth",
  rest: "/api/v1/rest",
  realtime: "/api/v1/realtime",
  storage: "/api/v1/storage",
  media: "/media",
  discovery: "/.well-known/mem",
} as const;

export const HOSTED_MEMEX_PUBLIC_ORIGIN = "https://memex.garden";
export const DEFAULT_LOCAL_MEMEX_GATEWAY_ORIGIN = "http://localhost:8787";
export const DEFAULT_LOCAL_MEMEX_WEB_APP_PORT = "3002";
export const DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN = `http://localhost:${DEFAULT_LOCAL_MEMEX_WEB_APP_PORT}`;

export const STORAGE_PUBLIC_OBJECT_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}/object/public`;
export const STORAGE_PUBLIC_IMAGE_RENDER_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}/render/image/public`;

export const MEMEX_RUNTIME_CONFIG_GLOBAL = "__memexRuntimeConfig" as const;

export const MEMEX_COMPATIBILITY_STATUSES = [
  "compatible",
  "extension_update_recommended",
  "extension_update_required",
  "server_update_recommended",
  "server_update_required",
  "server_maintenance",
  "unknown_protocol",
] as const;

export type MemexCompatibilityStatus =
  (typeof MEMEX_COMPATIBILITY_STATUSES)[number];

/** The error of a server that refuses a request of an incompatible client. */
export interface MemexCompatibilityErrorEnvelope {
  error: "memex_incompatible_client";
  errorCode: MemexCompatibilityStatus;
  message: string;
  blocked: boolean;
  componentToUpdate: "extension" | "server" | null;
  clientVersion: string;
  serverVersion: string;
  protocolVersion: number;
  minExtensionVersion: string;
  maxExtensionVersion: string | null;
  recommendedExtensionVersion: string;
  compatibilityRecordId: string;
  helpUrl?: string;
}

export type { MemexInstanceDiscovery } from "./contracts";
export type {
  GlobalWithMemexWebRuntimeConfig,
  MemexWebRuntimeConfig,
} from "./runtime-config";

export interface NativeHostInstance {
  /** The deployment the shell ships with; `origin: null` in a select request returns here. */
  defaultOrigin: string;
  /** The self-hosted origin the person chose, or null while on the default deployment. */
  selectedOrigin: string | null;
}

/** The web page asks the mobile shell to switch instance; `origin: null` returns to the shell's default deployment. */
export const MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_SELECT_INSTANCE_REQUEST";
/** Window event the shell dispatches when a switch fails. A successful switch reloads the app instead. */
export const MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE =
  "memex-mobile-select-instance-result";

export interface MobileSelectInstanceBridgeRequest {
  type: typeof MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE;
  requestId: string;
  /** What the person typed (bare host or URL); the shell normalises and runs discovery. */
  origin: string | null;
}

export interface MobileSelectInstanceBridgeResult {
  requestId: string;
  error: string;
}

export function parseMobileSelectInstanceBridgeRequest(
  rawData: string,
): MobileSelectInstanceBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as Partial<
      Record<keyof MobileSelectInstanceBridgeRequest, unknown>
    >;
    if (
      parsed?.type !== MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE ||
      typeof parsed.requestId !== "string" ||
      parsed.requestId.length === 0 ||
      (parsed.origin !== null &&
        (typeof parsed.origin !== "string" ||
          parsed.origin.trim().length === 0))
    ) {
      return null;
    }
    return {
      type: MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
      requestId: parsed.requestId,
      origin: parsed.origin,
    };
  } catch {
    return null;
  }
}

export type MemexSocialOperation =
  | "youtube-transcript"
  | "youtube-video"
  | "youtube-audio"
  | "youtube-channel"
  | "youtube-channel-search"
  | "youtube-channel-videos"
  | "substack-publication-search"
  | "x-post"
  | "x-profile"
  | "x-authenticated-profile"
  | "instagram-post"
  | "instagram-profile"
  | "tiktok-post"
  | "rumble-video"
  | "rumble-channel"
  | "facebook-post"
  | "linkedin-post"
  | "linkedin-company"
  | "linkedin-profile"
  | "reddit-post"
  | "reddit-comments"
  | "reddit-subreddit"
  | "web-json";

export type MemexSocialProviderMode = "memex" | "socialcrawl" | "disabled";

export type MemexSocialProviderCapabilities = {
  mode: MemexSocialProviderMode;
  operations: MemexSocialOperation[];
  configured: boolean;
};

export type MemexSocialProviderError = {
  error: "memex_social_provider_error";
  code:
    | "not_configured"
    | "unsupported_operation"
    | "authentication_failed"
    | "rate_limited"
    | "not_found"
    | "provider_unavailable"
    | "invalid_response";
  message: string;
  retryAfterSeconds?: number;
};
