import { Effect } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Json,
  Database,
} from "@app/common/features/core/database/database.types";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import type { McpActiveClient, McpActiveClientStorage } from "../types";
import type {
  OAuthClientRow,
  OAuthConsentRow,
  OAuthAuthorizationCodeRow,
  OAuthAccessTokenRow,
  OAuthRefreshTokenRow,
  RefreshTokenRotation,
  RuntimeMcpTokenRow,
  McpServerStorageInterface,
} from "./types";

interface McpServerStorageDeps {
  db: SupabaseClient<Database>;
}

export class McpServerStorage
  implements McpServerStorageInterface, McpActiveClientStorage
{
  constructor(private readonly deps: McpServerStorageDeps) {}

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
    const { data, error } = await this.deps.db
      .from("mcp_oauth_clients")
      .insert({
        ...client,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async getClientByClientId(clientId: string): Promise<OAuthClientRow | null> {
    const { data, error } = await this.deps.db
      .from("mcp_oauth_clients")
      .select("*")
      .eq("client_id", clientId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Promise<void> {
    const { error } = await this.deps.db.from("mcp_oauth_consents").upsert({
      ...consent,
      granted_at: new Date().toISOString(),
    });

    if (error) {
      throw error;
    }
  }

  async getConsent(
    params: Pick<OAuthConsentRow, "client_id" | "user_id" | "resource">,
  ): Promise<OAuthConsentRow | null> {
    const { data, error } = await this.deps.db
      .from("mcp_oauth_consents")
      .select("*")
      .eq("client_id", params.client_id)
      .eq("user_id", params.user_id)
      .eq("resource", params.resource)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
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
    const { error } = await this.deps.db
      .from("mcp_oauth_authorization_codes")
      .insert(code);

    if (error) {
      throw error;
    }
  }

  async getUnusedAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null> {
    const { data, error } = await this.deps.db
      .from("mcp_oauth_authorization_codes")
      .select("*")
      .eq("code_hash", codeHash)
      .is("consumed_at", null)
      .maybeSingle();

    if (error) {
      throw error;
    }
    return data;
  }

  async consumeAuthorizationCode(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodeRow | null> {
    const consumedAt = new Date().toISOString();
    const { data, error } = await this.deps.db
      .from("mcp_oauth_authorization_codes")
      .update({ consumed_at: consumedAt })
      .eq("code_hash", codeHash)
      .is("consumed_at", null)
      .gt("expires_at", consumedAt)
      .select("*")
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      return null;
    }

    return data;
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
    const { error } = await this.deps.db
      .from("mcp_oauth_access_tokens")
      .insert(token);

    if (error) {
      throw error;
    }
  }

  async getAccessTokenByHash(
    tokenHash: string,
  ): Promise<OAuthAccessTokenRow | null> {
    const { data, error } = await this.deps.db
      .from("mcp_oauth_access_tokens")
      .select("*")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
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
    const { error } = await this.deps.db
      .from("mcp_oauth_refresh_tokens")
      .insert(token);

    if (error) {
      throw error;
    }
  }

  async getRefreshTokenByHash(
    tokenHash: string,
  ): Promise<OAuthRefreshTokenRow | null> {
    const { data, error } = await this.deps.db
      .from("mcp_oauth_refresh_tokens")
      .select("*")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async rotateRefreshToken(
    params: RefreshTokenRotation,
  ): Promise<string | null> {
    const { data, error } = await this.deps.db.rpc(
      "rotate_mcp_oauth_refresh_token",
      {
        p_current_token_hash: params.currentTokenHash,
        p_client_id: params.clientId,
        p_resource: params.resource,
        p_access_token_hash: params.accessTokenHash,
        p_access_token_expires_at: params.accessTokenExpiresAt,
        p_refresh_token_hash: params.replacementTokenHash,
        p_refresh_token_expires_at: params.replacementTokenExpiresAt,
      },
    );
    if (error) {
      throw error;
    }
    return data;
  }

  async revokeAccessToken(tokenHash: string): Promise<void> {
    const { error } = await this.deps.db
      .from("mcp_oauth_access_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", tokenHash)
      .is("revoked_at", null);

    if (error) {
      throw error;
    }
  }

  async revokeRefreshToken(tokenHash: string): Promise<void> {
    const { error } = await this.deps.db
      .from("mcp_oauth_refresh_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", tokenHash)
      .is("revoked_at", null);

    if (error) {
      throw error;
    }
  }

  async updateClientMetadata(clientId: string, metadata: Json): Promise<void> {
    const { error } = await this.deps.db
      .from("mcp_oauth_clients")
      .update({
        metadata,
        updated_at: new Date().toISOString(),
      })
      .eq("client_id", clientId);

    if (error) {
      throw error;
    }
  }

  listActiveClientsForUser(
    userId: string,
  ): Effect.Effect<McpActiveClient[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const tokens = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("mcp_oauth_refresh_tokens")
          .select("client_id")
          .eq("user_id", userId)
          .is("revoked_at", null)
          .is("rotated_at", null)
          .gte("expires_at", new Date().toISOString())
          .abortSignal(signal),
      );
      const clientIds = [...new Set((tokens ?? []).map((t) => t.client_id))];
      if (clientIds.length === 0) {
        return [];
      }

      const clients = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("mcp_oauth_clients")
          .select("client_name, redirect_uris, metadata")
          .in("client_id", clientIds)
          .abortSignal(signal),
      );
      return clients ?? [];
    });
  }

  async getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Promise<Pick<
    RuntimeMcpTokenRow,
    "execution_id" | "user_id" | "scopes" | "expires_at" | "revoked_at"
  > | null> {
    const { data, error } = await this.deps.db
      .rpc("get_active_runtime_mcp_token", { p_token_hash: tokenHash })
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }
}
