import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { RuntimeEncryption } from "../../core/utils/encryption";
import {
  isCompatibleApiProvider,
  parseCompatibleApiKeyCredential,
} from "../../core/utils/api-key-credential";
import {
  CONNECTION_METADATA,
  mapConnection,
  mapEncryptedConnectionCredential,
  requiredData,
  type DatabaseRow,
} from "../utils/ai-runtime-rows";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeEncryptedConnectionCredential,
  CreateConnectionParams,
  ReplaceConnectionCredentialParams,
  ReplaceModelCatalogParams,
  SaveOpenRouterCredentialParams,
  SetConnectionValidationParams,
} from "../types";

/** The database and the key that protects the credentials in it. */
export interface EncryptedDatabase {
  db: SupabaseClient;
  encryption: RuntimeEncryption;
}

export function createConnection(
  database: EncryptedDatabase,
  params: CreateConnectionParams,
) {
  return attempt(async () => {
    const { db, encryption } = database;
    const encrypted = encryption.encryptText(params.credential);
    const apiKey =
      params.authMode === "api_key" && isCompatibleApiProvider(params.provider)
        ? parseCompatibleApiKeyCredential(params.provider, params.credential)
            .apiKey
        : params.credential;
    const { data, error } = await db
      .from("ai_runtime_connections")
      .insert({
        id: params.id,
        user_id: params.userId,
        provider: params.provider,
        auth_mode: params.authMode,
        display_name: params.displayName,
        provider_account_id: params.providerAccountId,
        credential_ciphertext: encrypted.ciphertext,
        credential_iv: encrypted.iv,
        credential_hint:
          params.authMode === "api_key" ? apiKey.slice(-4) : "subscription",
        status: "connected",
        capabilities: params.capabilities,
        validated_at: new Date().toISOString(),
      })
      .select("*")
      .single();
    return mapConnection(requiredData(data, error));
  });
}

export function listConnections(db: SupabaseClient, userId: string) {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_connections")
      .select(CONNECTION_METADATA)
      .eq("user_id", userId)
      .neq("status", "revoked")
      .order("updated_at", { ascending: false })
      .abortSignal(signal);
    return requiredData(data, error).map((row) => mapConnection(row));
  });
}

export function decryptConnectionCredential(
  encryption: RuntimeEncryption,
  stored: AiRuntimeEncryptedConnectionCredential,
): AiRuntimeConnectionCredential {
  if (
    stored.connection.provider === "openrouter" &&
    stored.connection.status !== "connected"
  ) {
    throw new Error("Reconnect the OpenRouter key in account settings");
  }
  return {
    connection: stored.connection,
    credential: encryption.decryptText(stored.encryptedCredential),
    credentialIv: stored.encryptedCredential.iv,
    credentialVersion: stored.credentialVersion,
    credentialWorkId: stored.credentialWorkId,
    credentialPersistedAt: stored.credentialPersistedAt,
  };
}

export function getConnection(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
) {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_connections")
      .select(CONNECTION_METADATA)
      .eq("id", connectionId)
      .eq("user_id", userId)
      .abortSignal(signal)
      .single();
    return mapConnection(requiredData(data, error));
  });
}

/** Check only the connections that have work on this runtime replica. */
export function getAuthorizedConnectionOwners(
  db: SupabaseClient,
  connectionIds: string[],
): Effect.Effect<Map<string, string>, unknown> {
  return Effect.gen(function* () {
    const owners = new Map<string, string>();
    const timeout = AbortSignal.timeout(3_000);
    // Bound each PostgREST URL even at maximum execution capacity.
    for (let i = 0; i < connectionIds.length; i += 100) {
      const rows = yield* attempt(async (signal) => {
        const { data, error } = await db
          .from("ai_runtime_connections")
          .select("id,user_id")
          .in("id", connectionIds.slice(i, i + 100))
          .eq("status", "connected")
          .abortSignal(AbortSignal.any([signal, timeout]));
        return requiredData(data, error);
      });
      for (const row of rows) owners.set(row.id, row.user_id);
    }
    return owners;
  });
}

export function listConnectedConnections(
  db: SupabaseClient,
  afterId: string | undefined,
  limit: number,
) {
  return attempt(async (signal) => {
    const page = db
      .from("ai_runtime_connections")
      .select("*")
      .eq("status", "connected")
      .order("id", { ascending: true })
      .limit(limit);
    const { data, error } = await (
      afterId ? page.gt("id", afterId) : page
    ).abortSignal(signal);
    return requiredData(data, error).map((row) => mapConnection(row));
  });
}

/** Preserve other connection metadata and replace the catalog only if its last discovery attempt matches. */
export function replaceConnectionModelCatalog(
  db: SupabaseClient,
  params: ReplaceModelCatalogParams,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    for (let round = 0; round < 3; round += 1) {
      const row = yield* attempt(async (signal) => {
        const { data, error } = await db
          .from("ai_runtime_connections")
          .select("runtime_metadata, updated_at, status")
          .eq("id", params.connectionId)
          .eq("user_id", params.userId)
          .abortSignal(signal)
          .single();
        return requiredData(data, error);
      });
      const metadata = (row.runtime_metadata ??
        {}) as ReplaceModelCatalogParams["catalog"];
      const existing = metadata.modelCatalog;
      const lastAttemptAt =
        existing && typeof existing === "object" && !Array.isArray(existing)
          ? existing.lastAttemptAt
          : undefined;
      if (
        row.status !== "connected" ||
        lastAttemptAt !== params.expectedLastAttemptAt
      )
        return false;
      const updated = yield* attempt(async () => {
        const { data, error } = await db
          .from("ai_runtime_connections")
          .update({
            runtime_metadata: {
              ...metadata,
              modelCatalog: params.catalog,
            },
          })
          .eq("id", params.connectionId)
          .eq("user_id", params.userId)
          .eq("status", "connected")
          .eq("updated_at", row.updated_at)
          .select("id")
          .maybeSingle();
        if (error) throw new Error(error.message);
        return data;
      });
      if (updated) return true;
    }
    return yield* Effect.fail(
      new Error(
        "Model catalog update conflicted with another connection update",
      ),
    );
  });
}

export function getConnectionCredential(
  database: EncryptedDatabase,
  userId: string,
  connectionId: string,
): Effect.Effect<AiRuntimeConnectionCredential, unknown> {
  return attempt(async (signal) => {
    const { db, encryption } = database;
    const { data, error } = await db
      .from("ai_runtime_connections")
      .select("*")
      .eq("id", connectionId)
      .eq("user_id", userId)
      .neq("status", "revoked")
      .abortSignal(signal)
      .single();
    return decryptConnectionCredential(
      encryption,
      mapEncryptedConnectionCredential(requiredData(data, error)),
    );
  });
}

export function replaceConnectionCredential(
  database: EncryptedDatabase,
  params: ReplaceConnectionCredentialParams,
): Effect.Effect<boolean, unknown> {
  return attempt(async () => {
    const { db, encryption } = database;
    const encrypted = encryption.encryptText(params.credential);
    const { data, error } = await db
      .from("ai_runtime_connections")
      .update({
        credential_ciphertext: encrypted.ciphertext,
        credential_iv: encrypted.iv,
      })
      .eq("id", params.connectionId)
      .eq("user_id", params.userId)
      .eq("credential_iv", params.credentialIv)
      .neq("status", "revoked")
      .select("id")
      .abortSignal(AbortSignal.timeout(10_000))
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  });
}

/** Is false for a connection that does not exist. */
export function isConnectionRevoked(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
): Effect.Effect<boolean, unknown> {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_connections")
      .select("id")
      .eq("id", connectionId)
      .eq("user_id", userId)
      .eq("status", "revoked")
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  });
}

export function revokeConnection(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const { error } = await db
      .from("ai_runtime_connections")
      // Keep the reference for existing sessions and execution history.
      .update({
        status: "revoked",
        credential_ciphertext: "",
        credential_iv: "",
        credential_hint: null,
      })
      .eq("id", connectionId)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  });
}

export function saveOpenRouterCredential(
  database: EncryptedDatabase,
  params: SaveOpenRouterCredentialParams,
) {
  return attempt(async () => {
    const { db, encryption } = database;
    const encrypted = encryption.encryptText(params.credential);
    const { data, error } = await db
      .rpc("save_openrouter_credential", {
        p_user_id: params.userId,
        p_billing_ciphertext: params.billing.ciphertext,
        p_billing_iv: params.billing.iv,
        p_key_hint: params.billing.keyHint,
        p_runtime_ciphertext: encrypted.ciphertext,
        p_runtime_iv: encrypted.iv,
        p_runtime_hint: params.credential.slice(-4),
        p_capabilities: params.capabilities,
      })
      .single<DatabaseRow>();
    return mapConnection(requiredData(data, error));
  });
}

export function setConnectionValidation(
  db: SupabaseClient,
  params: SetConnectionValidationParams,
) {
  return attempt(async () => {
    const now = new Date().toISOString();
    const { data, error } = await db
      .from("ai_runtime_connections")
      .update({
        status: params.valid ? "connected" : "invalid",
        validated_at: params.valid ? now : undefined,
        last_error: params.error
          ? { message: params.error, occurredAt: now }
          : null,
      })
      .eq("id", params.connectionId)
      .eq("user_id", params.userId)
      .eq("credential_iv", params.credentialIv)
      .neq("status", "revoked")
      .select("*")
      .single();
    return mapConnection(requiredData(data, error));
  });
}
