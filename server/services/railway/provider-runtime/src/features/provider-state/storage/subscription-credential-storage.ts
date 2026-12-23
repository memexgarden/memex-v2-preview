import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  requiredData,
  timestamp,
  type DatabaseRow,
} from "../utils/ai-runtime-rows";
import { codexAccountSubject } from "../../core/utils/native-home-bundle";
import type {
  ClaimSubscriptionRefreshParams,
  ConnectCodexSubscriptionParams,
  ReleaseSubscriptionRefreshParams,
  RequireReauthenticationParams,
  SaveSubscriptionCredentialParams,
  SubscriptionRefreshClaim,
  UpdateSubscriptionAuthWorkParams,
} from "../types";
import {
  createConnection,
  getConnection,
  getConnectionCredential,
  listConnections,
  type EncryptedDatabase,
} from "./connection-storage";

export async function saveSubscriptionCredential(
  database: EncryptedDatabase,
  params: SaveSubscriptionCredentialParams,
): Promise<void> {
  const { db, encryption } = database;
  const encrypted = encryption.encryptText(params.credential);
  const { error } = await db.rpc("save_ai_runtime_connection_credential", {
    p_user_id: params.userId,
    p_connection_id: params.connectionId,
    p_lease_token: params.leaseToken,
    p_ciphertext: encrypted.ciphertext,
    p_iv: encrypted.iv,
  });
  if (error) throw new Error(error.message);
}

export async function updateSubscriptionAuthWork(
  database: EncryptedDatabase,
  params: UpdateSubscriptionAuthWorkParams,
): Promise<number> {
  const { db, encryption } = database;
  const encrypted =
    params.credential === undefined
      ? undefined
      : encryption.encryptText(params.credential);
  const { data, error } = await db
    .rpc("update_ai_runtime_subscription_auth", {
      p_user_id: params.userId,
      p_connection_id: params.connectionId,
      p_lease_token: params.leaseToken,
      p_action: params.action,
      p_work_id: params.workId,
      p_expected_version: params.expectedVersion,
      p_ciphertext: encrypted?.ciphertext,
      p_iv: encrypted?.iv,
    })
    .abortSignal(AbortSignal.timeout(10_000));
  return Number(requiredData(data, error));
}

export async function claimSubscriptionRefresh(
  db: SupabaseClient,
  params: ClaimSubscriptionRefreshParams,
): Promise<SubscriptionRefreshClaim> {
  const { data, error } = await db
    .rpc("claim_ai_runtime_subscription_refresh", {
      p_user_id: params.userId,
      p_connection_id: params.connectionId,
      p_claim_token: params.claimToken,
      p_lease_seconds: params.leaseSeconds ?? 60,
    })
    .abortSignal(AbortSignal.timeout(10_000));
  const rows = requiredData(data, error);
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row || typeof row !== "object") {
    throw new Error("Subscription refresh claim returned no row");
  }
  const record = row as DatabaseRow;
  return {
    claimed: record.claimed === true,
    credentialVersion: Number(record.credential_version ?? 0),
    claimExpiresAt: timestamp(record.claim_expires_at),
  };
}

export async function releaseSubscriptionRefresh(
  db: SupabaseClient,
  params: ReleaseSubscriptionRefreshParams,
): Promise<void> {
  const { error } = await db
    .rpc("release_ai_runtime_subscription_refresh", {
      p_user_id: params.userId,
      p_connection_id: params.connectionId,
      p_claim_token: params.claimToken,
    })
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error(error.message);
}

export async function connectCodexSubscription(
  database: EncryptedDatabase,
  params: ConnectCodexSubscriptionParams,
) {
  const { db } = database;
  const subject = codexAccountSubject(params.credential);
  const existing = (await listConnections(db, params.userId)).filter(
    (connection) =>
      connection.provider === "codex" && connection.authMode === "subscription",
  );
  const matching: typeof existing = [];
  for (const connection of existing) {
    const stored = await getConnectionCredential(
      database,
      params.userId,
      connection.id,
    );
    if (
      subject &&
      (connection.account.providerAccountId === subject ||
        codexAccountSubject(stored.credential) === subject)
    ) {
      matching.push(connection);
    }
  }
  if (matching.length === 0) {
    return createConnection(database, {
      ...params,
      provider: "codex",
      authMode: "subscription",
      providerAccountId: subject,
    });
  }
  const connectionId = (
    matching.find(
      (connection) => connection.status === "reauthentication_required",
    ) ?? matching[0]
  ).id;
  const leaseToken = randomUUID();
  await saveSubscriptionCredential(database, {
    userId: params.userId,
    connectionId,
    leaseToken,
    credential: params.credential,
  });
  return getConnection(db, params.userId, connectionId);
}

export async function requireSubscriptionReauthentication(
  db: SupabaseClient,
  params: RequireReauthenticationParams,
): Promise<void> {
  const { error } = await db.rpc(
    "require_ai_runtime_connection_reauthentication",
    {
      p_user_id: params.userId,
      p_connection_id: params.connectionId,
      p_lease_token: params.leaseToken,
    },
  );
  if (error) throw new Error(error.message);
}
