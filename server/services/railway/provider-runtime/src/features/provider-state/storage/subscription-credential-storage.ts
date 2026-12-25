import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  requiredData,
  timestamp,
  type DatabaseRow,
} from "../utils/ai-runtime-rows";
import {
  codexAccountSubject,
  codexTokensRenewedAt,
} from "../../core/utils/native-home-bundle";
import type {
  ClaimSubscriptionRefreshParams,
  ConnectCodexSubscriptionParams,
  ReleaseSubscriptionRefreshParams,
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

export function saveSubscriptionCredential(
  database: EncryptedDatabase,
  params: SaveSubscriptionCredentialParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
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
  });
}

export function updateSubscriptionAuthWork(
  database: EncryptedDatabase,
  params: UpdateSubscriptionAuthWorkParams,
): Effect.Effect<number, unknown> {
  return attempt(async () => {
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
  });
}

export function claimSubscriptionRefresh(
  db: SupabaseClient,
  params: ClaimSubscriptionRefreshParams,
): Effect.Effect<SubscriptionRefreshClaim, unknown> {
  return attempt(async () => {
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
  });
}

export function releaseSubscriptionRefresh(
  db: SupabaseClient,
  params: ReleaseSubscriptionRefreshParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const { error } = await db
      .rpc("release_ai_runtime_subscription_refresh", {
        p_user_id: params.userId,
        p_connection_id: params.connectionId,
        p_claim_token: params.claimToken,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) throw new Error(error.message);
  });
}

export function connectCodexSubscription(
  database: EncryptedDatabase,
  params: ConnectCodexSubscriptionParams,
) {
  return Effect.gen(function* () {
    const { db } = database;
    const subject = codexAccountSubject(params.credential);
    const renewedAt = codexTokensRenewedAt(params.credential);
    const existing = (yield* listConnections(db, params.userId)).filter(
      (connection) =>
        connection.provider === "codex" &&
        connection.authMode === "subscription",
    );
    const matching: typeof existing = [];
    for (const connection of existing) {
      const stored = yield* getConnectionCredential(
        database,
        params.userId,
        connection.id,
      );
      if (
        subject &&
        (connection.account.providerAccountId === subject ||
          codexAccountSubject(stored.credential) === subject)
      ) {
        const storedAt = codexTokensRenewedAt(stored.credential);
        // A repeated save must not store its credential over a newer one.
        if (
          connection.status === "connected" &&
          renewedAt !== undefined &&
          storedAt !== undefined &&
          storedAt >= renewedAt
        ) {
          return connection;
        }
        matching.push(connection);
      }
    }
    if (matching.length === 0) {
      const id = randomUUID();
      params.onSave?.(id);
      return yield* createConnection(database, {
        ...params,
        id,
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
    params.onSave?.(connectionId);
    const leaseToken = randomUUID();
    yield* saveSubscriptionCredential(database, {
      userId: params.userId,
      connectionId,
      leaseToken,
      credential: params.credential,
    });
    return yield* getConnection(db, params.userId, connectionId);
  });
}
