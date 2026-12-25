import { Effect } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@app/common/features/core/database/database.types";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { readByIdsEffect } from "~/features/core/storage/read-by-ids";
import { writePostgrestEffect } from "~/features/core/utils/postgrest-write";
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
    return writePostgrestEffect(() =>
      this.deps.db
        .from("mcp_oauth_clients")
        .insert({
          ...client,
          updated_at: new Date().toISOString(),
        })
        .select("*")
        .single(),
    );
  }

  getClientByClientId(
    clientId: string,
  ): Effect.Effect<OAuthClientRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("mcp_oauth_clients")
        .select("*")
        .eq("client_id", clientId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  upsertConsent(
    consent: Pick<
      OAuthConsentRow,
      "client_id" | "user_id" | "resource" | "scope"
    >,
  ): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.from("mcp_oauth_consents").upsert({
        ...consent,
        granted_at: new Date().toISOString(),
      }),
    ).pipe(Effect.asVoid);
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
    return writePostgrestEffect(() =>
      this.deps.db.from("mcp_oauth_authorization_codes").insert(code),
    ).pipe(Effect.asVoid);
  }

  getUnusedAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("mcp_oauth_authorization_codes")
        .select("*")
        .eq("code_hash", codeHash)
        .is("consumed_at", null)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  consumeAuthorizationCode(
    codeHash: string,
  ): Effect.Effect<OAuthAuthorizationCodeRow | null, unknown> {
    return writePostgrestEffect(() => {
      const consumedAt = new Date().toISOString();
      return this.deps.db
        .from("mcp_oauth_authorization_codes")
        .update({ consumed_at: consumedAt })
        .eq("code_hash", codeHash)
        .is("consumed_at", null)
        .gt("expires_at", consumedAt)
        .select("*")
        .maybeSingle();
    });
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
    return writePostgrestEffect(() =>
      this.deps.db.from("mcp_oauth_access_tokens").insert(token),
    ).pipe(Effect.asVoid);
  }

  getAccessTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthAccessTokenRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("mcp_oauth_access_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .abortSignal(signal)
        .maybeSingle(),
    );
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
    return writePostgrestEffect(() =>
      this.deps.db.from("mcp_oauth_refresh_tokens").insert(token),
    ).pipe(Effect.asVoid);
  }

  getRefreshTokenByHash(
    tokenHash: string,
  ): Effect.Effect<OAuthRefreshTokenRow | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("mcp_oauth_refresh_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  rotateRefreshToken(
    params: RefreshTokenRotation,
  ): Effect.Effect<string | null, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db.rpc("rotate_mcp_oauth_refresh_token", {
        p_current_token_hash: params.currentTokenHash,
        p_client_id: params.clientId,
        p_resource: params.resource,
        p_access_token_hash: params.accessTokenHash,
        p_access_token_expires_at: params.accessTokenExpiresAt,
        p_refresh_token_hash: params.replacementTokenHash,
        p_refresh_token_expires_at: params.replacementTokenExpiresAt,
      }),
    );
  }

  revokeAccessToken(tokenHash: string): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("mcp_oauth_access_tokens")
        .update({ revoked_at: new Date().toISOString() })
        .eq("token_hash", tokenHash)
        .is("revoked_at", null),
    ).pipe(Effect.asVoid);
  }

  revokeRefreshToken(tokenHash: string): Effect.Effect<void, unknown> {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("mcp_oauth_refresh_tokens")
        .update({ revoked_at: new Date().toISOString() })
        .eq("token_hash", tokenHash)
        .is("revoked_at", null),
    ).pipe(Effect.asVoid);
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
      return yield* readByIdsEffect(
        tokens.map((token) => token.client_id),
        (batch, signal) =>
          this.deps.db
            .from("mcp_oauth_clients")
            .select("client_name, redirect_uris, metadata")
            .in("client_id", batch)
            .abortSignal(signal),
      );
    });
  }

  getRuntimeMcpTokenByHash(
    tokenHash: string,
  ): Effect.Effect<
    Pick<
      RuntimeMcpTokenRow,
      "execution_id" | "user_id" | "scopes" | "expires_at" | "revoked_at"
    > | null,
    unknown
  > {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .rpc("get_active_runtime_mcp_token", { p_token_hash: tokenHash })
        .abortSignal(signal)
        .maybeSingle(),
    );
  }
}
