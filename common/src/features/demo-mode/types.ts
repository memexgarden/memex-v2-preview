import type { AuthSessionPayload } from "../auth/services/types";

export type DemoSurface = "dashboard" | "sidebar" | "youtube" | "pdf";

export interface DemoModeConfig {
  enabled: true;
  slug: string;
  shadowSessionId: string;
  ownerUserId?: string;
  surface?: DemoSurface;
}

export type MaybeDemoModeConfig = DemoModeConfig | null;

export const DEMO_MODE_QUERY_PARAM = "demo";
export const ANONYMOUS_LANDING_DEMO_QUERY_PARAM = "landingDemo";
export const ANONYMOUS_LANDING_DEMO_QUERY_VALUE = "1";
export const LANDING_DEMO_CONVERSION_QUERY_PARAM = "demoConversion";
export const LANDING_DEMO_CONVERSION_QUERY_VALUE = "signup";
export const LANDING_DEMO_PRICING_HANDOFF_QUERY_VALUE = "pricing";
export const LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM = "demoUserId";
export const LANDING_DEMO_DEFAULT_SLUG = "landing-real-user";
export const LANDING_DEMO_EDGE_ORIGIN = "https://demo.memex.garden";
export const LANDING_DEMO_WEB_APP_ORIGIN = LANDING_DEMO_EDGE_ORIGIN;

export function isSeededLandingDemoOrigin(origin?: string): boolean {
  return origin === LANDING_DEMO_EDGE_ORIGIN;
}

export const PRODUCTION_LANDING_DEMO_OWNER_USER_ID =
  "59ccc19c-26e8-4223-86e1-f63ebe7789c2";
export const LOCAL_LANDING_DEMO_OWNER_USER_ID =
  "11111111-1111-4111-8111-111111111111";
export const LANDING_DEMO_ACCOUNT_EMAIL = "landingpage-demo@memex.garden";

export function isDemoUserId(userId: string | null | undefined): boolean {
  return (
    userId === PRODUCTION_LANDING_DEMO_OWNER_USER_ID ||
    userId === LOCAL_LANDING_DEMO_OWNER_USER_ID
  );
}

export function normalizeDemoSlug(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim();
  return normalized && /^[a-z0-9][a-z0-9-_]*$/i.test(normalized)
    ? normalized
    : null;
}

export function isLocalLandingDemoApiUrl(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  try {
    const url = new URL(value);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export function resolveLandingDemoOwnerUserIdForApiUrl(params: {
  slug: string | null | undefined;
  apiUrl?: string;
}): string | null {
  const slug = normalizeDemoSlug(params.slug);
  if (!slug) {
    return null;
  }

  if (slug !== LANDING_DEMO_DEFAULT_SLUG) {
    return null;
  }

  return isLocalLandingDemoApiUrl(params.apiUrl) ||
    isSeededLandingDemoOrigin(params.apiUrl)
    ? LOCAL_LANDING_DEMO_OWNER_USER_ID
    : PRODUCTION_LANDING_DEMO_OWNER_USER_ID;
}

export const isAuthSessionPayload = (
  value: unknown,
): value is AuthSessionPayload => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<AuthSessionPayload>;
  return (
    typeof candidate.accessToken === "string" &&
    typeof candidate.refreshToken === "string" &&
    (typeof candidate.expiresAt === "number" || candidate.expiresAt === null) &&
    (typeof candidate.tokenType === "string" || candidate.tokenType === null) &&
    (typeof candidate.providerToken === "string" ||
      candidate.providerToken === null) &&
    (typeof candidate.providerRefreshToken === "string" ||
      candidate.providerRefreshToken === null)
  );
};

export function parseLandingDemoSessionResponse(
  data: unknown,
): AuthSessionPayload {
  const session = (data as { session?: unknown } | null)?.session;
  if (!isAuthSessionPayload(session)) {
    throw new Error("Landing demo session response was invalid");
  }
  return session;
}

export const READ_ONLY_DEMO_ACCOUNT_ERROR_CODE =
  "READ_ONLY_DEMO_ACCOUNT" as const;

export const READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE =
  "This is a read-only demo account. Sign up with your own account to make changes.";

export class ReadOnlyDemoAccountError extends Error {
  readonly httpStatus = 403;
  readonly errorCode = READ_ONLY_DEMO_ACCOUNT_ERROR_CODE;

  constructor(message = READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE) {
    super(message);
    this.name = "ReadOnlyDemoAccountError";
  }
}
