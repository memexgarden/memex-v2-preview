import { randomUUID } from "node:crypto";
import type {
  AiRuntimeStorageInterface,
  AiRuntimeConnectionCredential,
} from "../../provider-state/types";
import {
  readSubscriptionRefreshToken,
  subscriptionCredentialExpiresAt,
} from "../../core/utils/native-home-bundle";
import type {
  RefreshSubscriptionConnectionResult,
  SubscriptionTokenRefreshServiceInterface,
} from "../types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import { sleepWithSignal } from "./subscription-credential-helpers";
import { needsSubscriptionRefresh } from "./subscription-refresh-policy";

const REFRESH_CLAIM_LEASE_SECONDS = 60;
const REFRESH_CLAIM_WAIT_TIMEOUT_MS = 45_000;
const REFRESH_CLAIM_POLL_INTERVAL_MS = 350;

/** Refreshes one credential under the claim that all runtime replicas share. */
export async function runLockedSubscriptionRefresh(params: {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "claimSubscriptionRefresh"
    | "getConnectionCredential"
    | "releaseSubscriptionRefresh"
    | "updateSubscriptionAuthWork"
  >;
  refresher: SubscriptionTokenRefreshServiceInterface;
  shutdownSignal: AbortSignal;
  userId: string;
  connectionId: string;
  leadMs: number;
  keepAliveAfterMs?: number;
  force: boolean;
}): Promise<RefreshSubscriptionConnectionResult> {
  const claimToken = randomUUID();
  const deadline = Date.now() + REFRESH_CLAIM_WAIT_TIMEOUT_MS;
  let claimed = false;

  try {
    while (!claimed) {
      params.shutdownSignal.throwIfAborted();
      const attempt = await params.storage.claimSubscriptionRefresh({
        userId: params.userId,
        connectionId: params.connectionId,
        claimToken,
        leaseSeconds: REFRESH_CLAIM_LEASE_SECONDS,
      });
      if (attempt.claimed) {
        claimed = true;
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          "Timed out waiting for another runtime instance to finish refreshing subscription credentials",
        );
      }
      await sleepWithSignal(
        REFRESH_CLAIM_POLL_INTERVAL_MS + Math.floor(Math.random() * 150),
        params.shutdownSignal,
      );
      const observed = await params.storage.getConnectionCredential(
        params.userId,
        params.connectionId,
      );
      if (observed.connection.status !== "connected") {
        throw new Error(
          `${observed.connection.provider} connection requires authentication`,
        );
      }
      if (
        !params.force &&
        !needsSubscriptionRefresh(observed, {
          leadMs: params.leadMs,
          keepAliveAfterMs: params.keepAliveAfterMs,
          force: false,
        })
      ) {
        console.warn(
          "[provider-runtime] subscription_credential_refresh_adopted",
          {
            connectionId: params.connectionId,
            provider: observed.connection.provider,
            version: observed.credentialVersion,
          },
        );
        return { credential: observed, refreshed: false };
      }
    }

    const latest = await params.storage.getConnectionCredential(
      params.userId,
      params.connectionId,
    );
    if (
      latest.connection.userId !== params.userId ||
      latest.connection.id !== params.connectionId
    ) {
      throw new Error("Subscription credential account mismatch");
    }
    const provider = latest.connection.provider;
    if (
      latest.connection.authMode !== "subscription" ||
      (provider !== "claude" && provider !== "codex")
    ) {
      return { credential: latest, refreshed: false };
    }
    if (latest.connection.status !== "connected") {
      throw new Error(`${provider} connection requires authentication`);
    }
    if (
      !needsSubscriptionRefresh(latest, {
        leadMs: params.leadMs,
        keepAliveAfterMs: params.keepAliveAfterMs,
        force: params.force,
      })
    ) {
      return { credential: latest, refreshed: false };
    }

    const previousExpiresAt = subscriptionCredentialExpiresAt(
      provider,
      latest.credential,
    );
    const previousRefreshToken = readSubscriptionRefreshToken(
      provider,
      latest.credential,
    );
    console.warn("[provider-runtime] subscription_credential_refresh_started", {
      connectionId: params.connectionId,
      provider,
      version: latest.credentialVersion,
      forced: params.force,
      keepAlive: params.keepAliveAfterMs !== undefined,
      expiresAt: previousExpiresAt,
    });
    let refreshedCredential: string;
    try {
      refreshedCredential = await runRuntimeEffect(
        params.refresher.refresh({
          provider,
          credential: latest.credential,
          signal: params.shutdownSignal,
        }),
      );
    } catch (error) {
      const authFailure = subscriptionAuthenticationFailure(error);
      console.warn(
        "[provider-runtime] subscription_credential_refresh_failed",
        {
          connectionId: params.connectionId,
          provider,
          version: latest.credentialVersion,
          authenticationFailure: Boolean(authFailure),
          reason: error instanceof Error ? error.message : String(error),
        },
      );
      if (authFailure) {
        await params.storage.updateSubscriptionAuthWork({
          userId: params.userId,
          connectionId: params.connectionId,
          leaseToken: claimToken,
          action: "invalidate",
          expectedVersion: latest.credentialVersion,
        });
        throw new Error(authFailure, { cause: error });
      }
      throw error;
    }

    const committed = await commitRefreshedCredential({
      storage: params.storage,
      userId: params.userId,
      connectionId: params.connectionId,
      provider,
      leaseToken: claimToken,
      latest,
      refreshedCredential,
      previousRefreshToken,
    });
    console.warn(
      "[provider-runtime] subscription_credential_refresh_succeeded",
      {
        connectionId: params.connectionId,
        provider,
        version: committed.credentialVersion,
        expiresAt: subscriptionCredentialExpiresAt(
          provider,
          committed.credential,
        ),
      },
    );
    return { credential: committed, refreshed: true };
  } finally {
    if (claimed) {
      await params.storage
        .releaseSubscriptionRefresh({
          userId: params.userId,
          connectionId: params.connectionId,
          claimToken,
        })
        .catch((releaseError) => {
          console.warn(
            "[provider-runtime] subscription_credential_refresh_release_failed",
            {
              connectionId: params.connectionId,
              reason:
                releaseError instanceof Error
                  ? releaseError.message
                  : String(releaseError),
            },
          );
        });
    }
  }
}

async function commitRefreshedCredential(params: {
  storage: Pick<
    AiRuntimeStorageInterface,
    "getConnectionCredential" | "updateSubscriptionAuthWork"
  >;
  userId: string;
  connectionId: string;
  provider: "claude" | "codex";
  leaseToken: string;
  latest: AiRuntimeConnectionCredential;
  refreshedCredential: string;
  previousRefreshToken?: string;
}): Promise<AiRuntimeConnectionCredential> {
  if (params.refreshedCredential === params.latest.credential) {
    return params.latest;
  }
  const version = await params.storage.updateSubscriptionAuthWork({
    userId: params.userId,
    connectionId: params.connectionId,
    leaseToken: params.leaseToken,
    action: "commit",
    expectedVersion: params.latest.credentialVersion,
    credential: params.refreshedCredential,
  });
  if (version >= 0) {
    return {
      ...params.latest,
      credential: params.refreshedCredential,
      credentialVersion: version,
    };
  }
  const reloaded = await params.storage.getConnectionCredential(
    params.userId,
    params.connectionId,
  );
  const reloadedRefreshToken = readSubscriptionRefreshToken(
    params.provider,
    reloaded.credential,
  );
  if (
    params.previousRefreshToken &&
    reloadedRefreshToken === params.previousRefreshToken
  ) {
    // Postgres still holds the single-use refresh token we just rotated.
    const retriedVersion = await params.storage.updateSubscriptionAuthWork({
      userId: params.userId,
      connectionId: params.connectionId,
      leaseToken: params.leaseToken,
      action: "commit",
      expectedVersion: reloaded.credentialVersion,
      credential: params.refreshedCredential,
    });
    if (retriedVersion >= 0) {
      return {
        ...reloaded,
        credential: params.refreshedCredential,
        credentialVersion: retriedVersion,
      };
    }
    throw new Error(
      "Refreshed subscription credential conflicted with concurrent credential updates",
    );
  }
  return reloaded;
}
