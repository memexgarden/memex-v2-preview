import { PENDING_CHECKOUT_VARIANT_PARAM } from "@/features/checkout-routing/utils/query-params";
import type { MemexAuthTokens } from "@app/common/features/core/utils/instance/memex-auth-payload";

export type McpAppConnection = {
  parentOrigin: string;
  nonce: string;
};

export interface MemexAuthUser {
  id: string;
  email?: string | null;
  is_anonymous?: boolean;
  created_at?: string;
  app_metadata?: { provider?: unknown };
  user_metadata?: {
    full_name?: string;
    name?: string;
    display_name?: string;
    avatar_url?: string;
    picture?: string;
  };
}

export type { MemexAuthTokens } from "@app/common/features/core/utils/instance/memex-auth-payload";
export { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from "@app/common/features/auth/types";

export interface MemexAuthSession extends MemexAuthTokens {
  expires_at: number;
  expires_in: number;
  token_type: string;
  user: MemexAuthUser;
}

export interface MemexAuthSessionClient {
  restoreSession(tokens: MemexAuthTokens): Promise<MemexAuthSession>;
  getSession(): Promise<MemexAuthSession | null>;
  subscribe(listener: (session: MemexAuthSession | null) => void): () => void;
}

export type TwitterClaimDashboardNotice =
  | {
      kind: "claimed";
      displayName: string | null;
    }
  | {
      kind: "handle-mismatch";
      expectedTwitterHandle: string;
      authenticatedTwitterHandle: string | null;
    };

export { accessTokenUserId } from "./utils/access-token-claims";

/**
 * A dashboard URL with this parameter starts an X link from that page, so the
 * web auth client stores the sign-in and later takes its callback.
 */
export const X_LINK_START_QUERY_PARAM = "startXLink";

/** The account that asked for the X link. The page links X to no other one. */
export const X_LINK_ACCOUNT_QUERY_PARAM = "xLinkAccount";

/** The dashboard page that relays the linked session to the opener. */
export function buildXLinkAuthRelayUrl(
  dashboardUrl: string,
  requestId: string,
): string {
  const relayUrl = new URL(dashboardUrl);
  relayUrl.search = "";
  relayUrl.hash = "";
  relayUrl.searchParams.set("mode", "auth");
  relayUrl.searchParams.set("requestId", requestId);
  return relayUrl.toString();
}

const AUTH_PATH = "/auth";
export const NEXT_PATH_PARAM = "next";
const PENDING_CHECKOUT_OFFER_PARAM = "checkoutOffer";
const ONBOARDING_OFFER_CHECKOUT_VALUE = "onboarding";

export function isSafePostAuthPath(
  path: string | null | undefined,
): path is string {
  return (
    typeof path === "string" &&
    path.startsWith("/") &&
    !path.startsWith("//") &&
    path !== AUTH_PATH &&
    !path.startsWith(`${AUTH_PATH}?`)
  );
}

/**
 * Returns `next` if it passes the path text check, or null otherwise.
 * Validate the resolved origin separately before using the path for navigation.
 */
export function getSafePostAuthNextPath(search?: string): string | null {
  const nextPath = new URLSearchParams(search ?? "").get(NEXT_PATH_PARAM);
  return isSafePostAuthPath(nextPath) ? nextPath : null;
}

export function buildAuthPath(search?: string): string {
  const params = new URLSearchParams(search ?? "");
  const nextSearch = params.toString();
  return `${AUTH_PATH}${nextSearch ? `?${nextSearch}` : ""}`;
}
export function buildAuthRedirectPath(params: {
  pathname: string;
  search?: string;
  checkoutVariantId?: string;
  applyOnboardingOfferDiscount?: boolean;
}): string {
  const nextParams = new URLSearchParams(params.search ?? "");
  if (params.checkoutVariantId) {
    nextParams.set(PENDING_CHECKOUT_VARIANT_PARAM, params.checkoutVariantId);
  }
  if (params.applyOnboardingOfferDiscount) {
    nextParams.set(
      PENDING_CHECKOUT_OFFER_PARAM,
      ONBOARDING_OFFER_CHECKOUT_VALUE,
    );
  }
  const nextPath = `${params.pathname}${nextParams.toString() ? `?${nextParams.toString()}` : ""}`;
  const authParams = new URLSearchParams();
  authParams.set(NEXT_PATH_PARAM, nextPath);
  return `${AUTH_PATH}?${authParams.toString()}`;
}
