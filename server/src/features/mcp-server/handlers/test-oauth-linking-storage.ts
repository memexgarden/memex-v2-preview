import { createHash } from "node:crypto";
import type {
  Database,
  Json,
} from "@app/common/features/core/database/database.types";
import type { McpOAuthClientSource } from "../types";
import type { McpServerStorageInterface } from "../storage/types";

type OAuthClientRow = Database["public"]["Tables"]["mcp_oauth_clients"]["Row"];
type OAuthAuthorizationCodeRow =
  Database["public"]["Tables"]["mcp_oauth_authorization_codes"]["Row"];
type OAuthAccessTokenRow =
  Database["public"]["Tables"]["mcp_oauth_access_tokens"]["Row"];
type OAuthRefreshTokenRow =
  Database["public"]["Tables"]["mcp_oauth_refresh_tokens"]["Row"];
type OAuthConsentRow =
  Database["public"]["Tables"]["mcp_oauth_consents"]["Row"];

type RuntimeMcpToken = NonNullable<
  Awaited<ReturnType<McpServerStorageInterface["getRuntimeMcpTokenByHash"]>>
>;

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

/**
 * Stateful in-memory implementation of McpServerStorageInterface matching the
 * Postgres constraints and atomic consumption semantics used in production.
 */
export class InMemoryMcpOAuthStorage implements McpServerStorageInterface {
  readonly clients = new Map<string, OAuthClientRow>();
  readonly consents = new Map<string, OAuthConsentRow>();
  readonly codes = new Map<string, OAuthAuthorizationCodeRow>();
  readonly accessTokens = new Map<string, OAuthAccessTokenRow>();
  readonly refreshTokens = new Map<string, OAuthRefreshTokenRow>();
  readonly runtimeTokens = new Map<string, RuntimeMcpToken>();

  async createClient(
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
  ): Promise<OAuthClientRow> {
    const now = new Date().toISOString();
    const row: OAuthClientRow = {
      ...client,
      created_at: now,
      updated_at: now,
      disabled_at: null,
    };
    this.clients.set(row.client_id, row);
    return row;
  }

  async getClientByClientId(clientId: string): Promise<OAuthClientRow | null> {
    return this.clients.get(clientId) ?? null;
  }

  disableClient(clientId: string): void {
    const client = this.clients.get(clientId);
    if (!client) {
      throw new Error(`Client not found: ${clientId}`);
    }
    client.disabled_at = new Date().toISOString();
  }

  async upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Promise<void> {
    const now = new Date().toISOString();
    const key = `${consent.client_id}::${consent.user_id}::${consent.resource}`;
    this.consents.set(key, { ...consent, granted_at: now });
  }

  async getConsent(
    params: Pick<OAuthConsentRow, "client_id" | "user_id" | "resource">,
  ): Promise<OAuthConsentRow | null> {
    const key = `${params.client_id}::${params.user_id}::${params.resource}`;
    return this.consents.get(key) ?? null;
  }

  async createAuthorizationCode(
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
  ): Promise<void> {
    this.codes.set(code.code_hash, {
      ...code,
      created_at: new Date().toISOString(),
      consumed_at: null,
    });
  }

  async getUnusedAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null> {
    const row = this.codes.get(codeHash);
    return row && row.consumed_at == null ? { ...row } : null;
  }

  async consumeAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null> {
    const row = this.codes.get(codeHash);
    if (!row || row.consumed_at != null) {
      return null;
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      return null;
    }
    row.consumed_at = new Date().toISOString();
    return { ...row };
  }

  expireAuthorizationCode(code: string): void {
    const row = this.codes.get(sha256Base64Url(code));
    if (!row) {
      throw new Error("Authorization code not found");
    }
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
  }

  async createAccessToken(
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
  ): Promise<void> {
    this.accessTokens.set(token.token_hash, {
      ...token,
      created_at: new Date().toISOString(),
      revoked_at: null,
    });
  }

  async getAccessTokenByHash(
    tokenHash: string,
  ): Promise<OAuthAccessTokenRow | null> {
    const row = this.accessTokens.get(tokenHash);
    return row ? { ...row } : null;
  }

  expireAccessToken(token: string): void {
    const row = this.accessTokens.get(sha256Base64Url(token));
    if (!row) {
      throw new Error("Access token not found");
    }
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
  }

  async createRefreshToken(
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
  ): Promise<void> {
    this.refreshTokens.set(token.token_hash, {
      ...token,
      created_at: new Date().toISOString(),
      revoked_at: null,
      rotated_at: null,
      replacement_token_hash: null,
    });
  }

  async getRefreshTokenByHash(
    tokenHash: string,
  ): Promise<OAuthRefreshTokenRow | null> {
    const row = this.refreshTokens.get(tokenHash);
    return row ? { ...row } : null;
  }

  async consumeRefreshToken(params: {
    tokenHash: string;
    clientId: string;
  }): Promise<OAuthRefreshTokenRow | null> {
    const row = this.refreshTokens.get(params.tokenHash);
    if (
      !row ||
      row.client_id !== params.clientId ||
      row.revoked_at != null ||
      row.rotated_at != null
    ) {
      return null;
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      return null;
    }
    row.rotated_at = new Date().toISOString();
    return { ...row };
  }

  async linkRefreshTokenReplacement(params: {
    currentTokenHash: string;
    replacementTokenHash: string;
  }): Promise<void> {
    const row = this.refreshTokens.get(params.currentTokenHash);
    if (row) {
      row.replacement_token_hash = params.replacementTokenHash;
    }
  }

  async rotateRefreshToken(
    params: Parameters<McpServerStorageInterface["rotateRefreshToken"]>[0],
  ): Promise<string | null> {
    const row = this.refreshTokens.get(params.currentTokenHash);
    if (!row || row.client_id !== params.clientId) return null;
    if (row.rotated_at != null) {
      const revokedAt = new Date().toISOString();
      for (const tokens of [this.accessTokens, this.refreshTokens]) {
        for (const token of tokens.values()) {
          if (token.family_id === row.family_id) token.revoked_at ??= revokedAt;
        }
      }
      return null;
    }
    if (row.revoked_at != null || Date.parse(row.expires_at) <= Date.now()) {
      return null;
    }

    const grant = {
      family_id: row.family_id,
      client_id: row.client_id,
      user_id: row.user_id,
      resource: params.resource,
      scope: row.scope,
    };
    row.rotated_at = new Date().toISOString();
    row.revoked_at = row.rotated_at;
    row.replacement_token_hash = params.replacementTokenHash;
    await Promise.all([
      this.createAccessToken({
        ...grant,
        token_hash: params.accessTokenHash,
        expires_at: params.accessTokenExpiresAt,
      }),
      this.createRefreshToken({
        ...grant,
        token_hash: params.replacementTokenHash,
        expires_at: params.replacementTokenExpiresAt,
      }),
    ]);
    return row.scope;
  }

  async revokeAccessToken(tokenHash: string): Promise<void> {
    const row = this.accessTokens.get(tokenHash);
    if (row) {
      row.revoked_at = new Date().toISOString();
    }
  }

  async revokeRefreshToken(tokenHash: string): Promise<void> {
    const row = this.refreshTokens.get(tokenHash);
    if (row) {
      row.revoked_at = new Date().toISOString();
    }
  }

  async updateClientMetadata(clientId: string, metadata: Json): Promise<void> {
    const client = this.clients.get(clientId);
    if (client) {
      client.metadata = metadata;
      client.updated_at = new Date().toISOString();
    }
  }

  async listActiveClientSourcesForUser(): Promise<McpOAuthClientSource[]> {
    return [];
  }

  async getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Promise<RuntimeMcpToken | null> {
    return this.runtimeTokens.get(tokenHash) ?? null;
  }
}
