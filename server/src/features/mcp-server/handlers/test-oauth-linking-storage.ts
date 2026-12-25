import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { Database } from "@app/common/features/core/database/database.types";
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
  Effect.Success<
    ReturnType<McpServerStorageInterface["getRuntimeMcpTokenByHash"]>
  >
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
  ): Effect.Effect<OAuthClientRow, unknown> {
    return Effect.sync(() => {
      const now = new Date().toISOString();
      const row: OAuthClientRow = {
        ...client,
        created_at: now,
        updated_at: now,
        disabled_at: null,
      };
      this.clients.set(row.client_id, row);
      return row;
    });
  }

  getClientByClientId(
    clientId: string,
  ): Effect.Effect<OAuthClientRow | null, unknown> {
    return Effect.sync(() => this.clients.get(clientId) ?? null);
  }

  disableClient(clientId: string): void {
    const client = this.clients.get(clientId);
    if (!client) {
      throw new Error(`Client not found: ${clientId}`);
    }
    client.disabled_at = new Date().toISOString();
  }

  upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      const now = new Date().toISOString();
      const key = `${consent.client_id}::${consent.user_id}::${consent.resource}`;
      this.consents.set(key, { ...consent, granted_at: now });
    });
  }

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
  ): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      this.codes.set(code.code_hash, {
        ...code,
        created_at: new Date().toISOString(),
        consumed_at: null,
      });
    });
  }

  getUnusedAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown> {
    return Effect.sync(() => {
      const row = this.codes.get(codeHash);
      return row && row.consumed_at == null ? { ...row } : null;
    });
  }

  consumeAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown> {
    return Effect.sync(() => {
      const row = this.codes.get(codeHash);
      if (!row || row.consumed_at != null) {
        return null;
      }
      if (Date.parse(row.expires_at) <= Date.now()) {
        return null;
      }
      row.consumed_at = new Date().toISOString();
      return { ...row };
    });
  }

  expireAuthorizationCode(code: string): void {
    const row = this.codes.get(sha256Base64Url(code));
    if (!row) {
      throw new Error("Authorization code not found");
    }
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
  }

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
  ): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      this.accessTokens.set(token.token_hash, {
        ...token,
        created_at: new Date().toISOString(),
        revoked_at: null,
      });
    });
  }

  getAccessTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthAccessTokenRow | null, unknown> {
    return Effect.sync(() => {
      const row = this.accessTokens.get(tokenHash);
      return row ? { ...row } : null;
    });
  }

  expireAccessToken(token: string): void {
    const row = this.accessTokens.get(sha256Base64Url(token));
    if (!row) {
      throw new Error("Access token not found");
    }
    row.expires_at = new Date(Date.now() - 60_000).toISOString();
  }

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
  ): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      this.refreshTokens.set(token.token_hash, {
        ...token,
        created_at: new Date().toISOString(),
        revoked_at: null,
        rotated_at: null,
        replacement_token_hash: null,
      });
    });
  }

  getRefreshTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthRefreshTokenRow | null, unknown> {
    return Effect.sync(() => {
      const row = this.refreshTokens.get(tokenHash);
      return row ? { ...row } : null;
    });
  }

  rotateRefreshToken(
    params: Parameters<McpServerStorageInterface["rotateRefreshToken"]>[0],
  ): Effect.Effect<string | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const row = this.refreshTokens.get(params.currentTokenHash);
      if (!row || row.client_id !== params.clientId) return null;
      if (row.rotated_at != null) {
        const revokedAt = new Date().toISOString();
        for (const tokens of [this.accessTokens, this.refreshTokens]) {
          for (const token of tokens.values()) {
            if (token.family_id === row.family_id)
              token.revoked_at ??= revokedAt;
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
      yield* Effect.all([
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
    });
  }

  revokeAccessToken(tokenHash: string): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      const row = this.accessTokens.get(tokenHash);
      if (row) {
        row.revoked_at = new Date().toISOString();
      }
    });
  }

  revokeRefreshToken(tokenHash: string): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      const row = this.refreshTokens.get(tokenHash);
      if (row) {
        row.revoked_at = new Date().toISOString();
      }
    });
  }

  getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Effect.Effect<RuntimeMcpToken | null, unknown> {
    return Effect.sync(() => this.runtimeTokens.get(tokenHash) ?? null);
  }
}
