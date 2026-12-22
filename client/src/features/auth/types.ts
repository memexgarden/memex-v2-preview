import type { MemexAuthTokens } from "@app/common/features/auth";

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

export type { MemexAuthTokens } from "@app/common/features/auth";
export { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from "@app/common/features/auth/mobile-oauth-bridge";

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

/**
 * A dashboard URL with this parameter starts an X link from that page, so the
 * web auth client stores the sign-in and later takes its callback.
 */
export const X_LINK_START_QUERY_PARAM = "startXLink";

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
