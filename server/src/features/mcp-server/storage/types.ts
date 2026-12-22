import type {
  Database,
  Json,
} from "@app/common/features/core/database/database.types";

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
  ): Promise<OAuthClientRow>;
  getClientByClientId(clientId: string): Promise<OAuthClientRow | null>;
  upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Promise<void>;
  getConsent(
    params: Pick<OAuthConsentRow, "client_id" | "user_id" | "resource">,
  ): Promise<OAuthConsentRow | null>;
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
  ): Promise<void>;
  getUnusedAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null>;
  consumeAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null>;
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
  ): Promise<void>;
  getAccessTokenByHash(tokenHash: string): Promise<OAuthAccessTokenRow | null>;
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
  ): Promise<void>;
  getRefreshTokenByHash(
    tokenHash: string,
  ): Promise<OAuthRefreshTokenRow | null>;
  rotateRefreshToken(params: RefreshTokenRotation): Promise<string | null>;
  revokeAccessToken(tokenHash: string): Promise<void>;
  revokeRefreshToken(tokenHash: string): Promise<void>;
  updateClientMetadata(clientId: string, metadata: Json): Promise<void>;
  getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Promise<Pick<
    RuntimeMcpTokenRow,
    "execution_id" | "user_id" | "scopes" | "expires_at" | "revoked_at"
  > | null>;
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
