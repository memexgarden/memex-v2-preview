import type { Effect } from "effect";
import type { Database } from "@app/common/features/core/database/database.types";

export interface McpServerStorageInterface {
  createClient(
    client: Pick<
      OAuthClientRow,
      | "client_id"
      | "client_name"
      | "redirect_uris"
      | "grant_types"
      | "response_types"
      | "token_endpoint_auth_method"
      | "scope"
      | "metadata"
    >,
  ): Effect.Effect<OAuthClientRow, unknown>;
  getClientByClientId(
    clientId: string,
  ): Effect.Effect<OAuthClientRow | null, unknown>;
  upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Effect.Effect<void, unknown>;
  createAuthorizationCode(
    code: Pick<
      OAuthAuthorizationCodeRow,
      | "code_hash"
      | "client_id"
      | "user_id"
      | "redirect_uri"
      | "resource"
      | "scope"
      | "code_challenge"
      | "code_challenge_method"
      | "expires_at"
    >,
  ): Effect.Effect<void, unknown>;
  getUnusedAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown>;
  consumeAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown>;
  createAccessToken(
    token: Pick<
      OAuthAccessTokenRow,
      | "token_hash"
      | "family_id"
      | "client_id"
      | "user_id"
      | "resource"
      | "scope"
      | "expires_at"
    >,
  ): Effect.Effect<void, unknown>;
  getAccessTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthAccessTokenRow | null, unknown>;
  createRefreshToken(
    token: Pick<
      OAuthRefreshTokenRow,
      | "token_hash"
      | "family_id"
      | "client_id"
      | "user_id"
      | "resource"
      | "scope"
      | "expires_at"
    >,
  ): Effect.Effect<void, unknown>;
  getRefreshTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthRefreshTokenRow | null, unknown>;
  rotateRefreshToken(
    params: RefreshTokenRotation,
  ): Effect.Effect<string | null, unknown>;
  revokeAccessToken(tokenHash: string): Effect.Effect<void, unknown>;
  revokeRefreshToken(tokenHash: string): Effect.Effect<void, unknown>;
  getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Effect.Effect<
    Pick<
      RuntimeMcpTokenRow,
      "execution_id" | "user_id" | "scopes" | "expires_at" | "revoked_at"
    > | null,
    unknown
  >;
}

export type OAuthClientRow =
  Database["public"]["Tables"]["mcp_oauth_clients"]["Row"];

export type OAuthConsentRow =
  Database["public"]["Tables"]["mcp_oauth_consents"]["Row"];

export type OAuthAuthorizationCodeRow =
  Database["public"]["Tables"]["mcp_oauth_authorization_codes"]["Row"];

export type OAuthAccessTokenRow =
  Database["public"]["Tables"]["mcp_oauth_access_tokens"]["Row"];

export type OAuthRefreshTokenRow =
  Database["public"]["Tables"]["mcp_oauth_refresh_tokens"]["Row"];

export type RefreshTokenRotation = {
  currentTokenHash: string;
  clientId: string;
  resource: string;
  accessTokenHash: string;
  accessTokenExpiresAt: string;
  replacementTokenHash: string;
  replacementTokenExpiresAt: string;
};

export type RuntimeMcpTokenRow =
  Database["public"]["Tables"]["ai_runtime_mcp_tokens"]["Row"];
