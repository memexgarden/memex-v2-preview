import type { AuthSessionPayload, OAuthProviderId } from "./services/types";

export const MOBILE_OAUTH_REQUEST_MESSAGE_TYPE = "MEMEX_MOBILE_OAUTH_REQUEST";
export const MOBILE_OAUTH_RESUME_MESSAGE_TYPE = "MEMEX_MOBILE_OAUTH_RESUME";
export const MOBILE_OAUTH_RESULT_EVENT_TYPE = "memex-mobile-oauth-result";
export const MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM = "mobileOauthCallbackUrl";

export type SupportedMobileOAuthProvider = Extract<
  OAuthProviderId,
  "apple" | "google" | "twitter"
>;

export interface MobileOAuthBridgeRequest {
  type: typeof MOBILE_OAUTH_REQUEST_MESSAGE_TYPE;
  provider: SupportedMobileOAuthProvider;
  requestId: string;
  returnUrl: string;
  scopes?: string;
  linkAccessToken?: string;
}

export interface MobileOAuthBridgeResult {
  requestId: string;
  provider: SupportedMobileOAuthProvider;
  callbackUrl?: string;
  session?: AuthSessionPayload;
  challenge?: string;
  resumed?: boolean;
  error?: string;
}

export function parseMobileOAuthBridgeRequest(
  rawData: string,
):
  | MobileOAuthBridgeRequest
  | { type: typeof MOBILE_OAUTH_RESUME_MESSAGE_TYPE }
  | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
      provider?: string;
      requestId?: string;
      returnUrl?: string;
      scopes?: string;
      linkAccessToken?: string;
    };

    if (parsed?.type === MOBILE_OAUTH_RESUME_MESSAGE_TYPE) {
      return { type: MOBILE_OAUTH_RESUME_MESSAGE_TYPE };
    }
    if (
      parsed.type !== MOBILE_OAUTH_REQUEST_MESSAGE_TYPE ||
      (parsed.provider !== "apple" &&
        parsed.provider !== "google" &&
        parsed.provider !== "twitter") ||
      typeof parsed.requestId !== "string" ||
      parsed.requestId.length === 0 ||
      typeof parsed.returnUrl !== "string" ||
      parsed.returnUrl.length === 0
    ) {
      return null;
    }

    return {
      type: parsed.type,
      provider: parsed.provider,
      requestId: parsed.requestId,
      returnUrl: parsed.returnUrl,
      linkAccessToken:
        typeof parsed.linkAccessToken === "string"
          ? parsed.linkAccessToken
          : undefined,
      scopes:
        typeof parsed.scopes === "string" && parsed.scopes.length > 0
          ? parsed.scopes
          : undefined,
    };
  } catch {
    return null;
  }
}

export const MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE =
  "MEMEX_MOBILE_AUTH_STATE_SYNC";

export interface MobileAuthStateSyncBridgeRequest {
  type: typeof MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE;
  hasAuthSession: boolean;
  userId?: string;
  remainingUsageBalanceMicros?: number;
}

export function parseMobileAuthStateSyncBridgeRequest(
  rawData: string,
): MobileAuthStateSyncBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
      hasAuthSession?: unknown;
      userId?: unknown;
      remainingUsageBalanceMicros?: unknown;
    };

    if (
      parsed.type !== MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE ||
      typeof parsed.hasAuthSession !== "boolean"
    ) {
      return null;
    }

    return {
      type: parsed.type,
      hasAuthSession: parsed.hasAuthSession,
      userId:
        typeof parsed.userId === "string" && parsed.userId.length > 0
          ? parsed.userId
          : undefined,
      remainingUsageBalanceMicros:
        typeof parsed.remainingUsageBalanceMicros === "number" &&
        Number.isFinite(parsed.remainingUsageBalanceMicros)
          ? parsed.remainingUsageBalanceMicros
          : undefined,
    };
  } catch {
    return null;
  }
}

export const MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE =
  "MEMEX_MOBILE_AUTH_SESSION_SYNC";
export const MOBILE_AUTH_REQUIRED_MESSAGE_TYPE = "MEMEX_MOBILE_AUTH_REQUIRED";

export interface MobileAuthSessionSyncBridgeRequest {
  type: typeof MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE;
  session: AuthSessionPayload | null;
  reason?: string;
}

export interface MobileAuthRequiredBridgeRequest {
  type: typeof MOBILE_AUTH_REQUIRED_MESSAGE_TYPE;
  reason?: string;
}

function isAuthSessionPayload(value: unknown): value is AuthSessionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<AuthSessionPayload>;
  return (
    typeof candidate.accessToken === "string" &&
    typeof candidate.refreshToken === "string" &&
    (candidate.expiresAt == null || typeof candidate.expiresAt === "number") &&
    (candidate.tokenType == null || typeof candidate.tokenType === "string") &&
    (candidate.providerToken == null ||
      typeof candidate.providerToken === "string") &&
    (candidate.providerRefreshToken == null ||
      typeof candidate.providerRefreshToken === "string")
  );
}

export function parseMobileAuthSessionSyncBridgeRequest(
  rawData: string,
): MobileAuthSessionSyncBridgeRequest | MobileAuthRequiredBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
      session?: unknown;
      reason?: unknown;
    };

    if (parsed.type === MOBILE_AUTH_REQUIRED_MESSAGE_TYPE) {
      return {
        type: parsed.type,
        reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
      };
    }

    if (parsed.type !== MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
      return null;
    }

    if (parsed.session == null) {
      return {
        type: parsed.type,
        session: null,
        reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
      };
    }

    if (!isAuthSessionPayload(parsed.session)) {
      return null;
    }

    return {
      type: parsed.type,
      session: parsed.session,
      reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
    };
  } catch {
    return null;
  }
}
