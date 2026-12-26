import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeStorageInterface,
  SubscriptionCredentialFilesInterface,
} from "../../provider-state/types";
import { subscriptionCredentialExpiresAt } from "../../core/utils/native-home-bundle";
import type {
  RefreshSubscriptionConnectionResult,
  SubscriptionTokenRefreshServiceInterface,
} from "../types";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import {
  readUnsavedCredential,
  saveRefreshedCredential,
} from "./save-refreshed-credential";
import { attempt } from "../../core/utils/attempt";
import { sleepWithSignal } from "./subscription-credential-helpers";
import { needsSubscriptionRefresh } from "./subscription-refresh-policy";

export const REFRESH_CLAIM_LEASE_SECONDS = 60;
const REFRESH_CLAIM_WAIT_TIMEOUT_MS = 45_000;
const REFRESH_CLAIM_POLL_INTERVAL_MS = 350;
/** One provider request of 30 seconds and one save of 10 seconds. */
const PROVIDER_REFRESH_RESERVE_MS = 40_000;

interface LockedRefreshParams {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "claimSubscriptionRefresh"
    | "getConnectionCredential"
    | "releaseSubscriptionRefresh"
    | "updateSubscriptionAuthWork"
  >;
  files: SubscriptionCredentialFilesInterface;
  refresher: SubscriptionTokenRefreshServiceInterface;
  shutdownSignal: AbortSignal;
  userId: string;
  connectionId: string;
  leadMs: number;
  keepAliveAfterMs?: number;
  force: boolean;
}

/** Refreshes one credential under the claim that all runtime replicas share. */
export function runLockedSubscriptionRefresh(
  params: LockedRefreshParams,
): Effect.Effect<RefreshSubscriptionConnectionResult, unknown> {
  return Effect.gen(function* () {
    const claimToken = randomUUID();
    const claim = yield* claimRefresh(params, claimToken);
    if (claim.adopted) return { credential: claim.adopted, refreshed: false };
    return yield* refreshClaimedCredential({
      ...params,
      claimToken,
      leaseEndsAt: claim.leaseEndsAt,
    }).pipe(Effect.ensuring(releaseRefresh(params, claimToken)));
  });
}

function checkRunning(
  shutdownSignal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => shutdownSignal.throwIfAborted(),
    catch: (error) => error,
  });
}

/** Waits for the claim, or adopts the refresh of the runtime that holds it. */
function claimRefresh(
  params: LockedRefreshParams,
  claimToken: string,
): Effect.Effect<
  { leaseEndsAt: number; adopted?: AiRuntimeConnectionCredential },
  unknown
> {
  return Effect.gen(function* () {
    const deadline = Date.now() + REFRESH_CLAIM_WAIT_TIMEOUT_MS;
    while (true) {
      yield* checkRunning(params.shutdownSignal);
      const leaseEndsAt = Date.now() + REFRESH_CLAIM_LEASE_SECONDS * 1_000;
      const { claimed } = yield* params.storage.claimSubscriptionRefresh({
        userId: params.userId,
        connectionId: params.connectionId,
        claimToken,
        leaseSeconds: REFRESH_CLAIM_LEASE_SECONDS,
      });
      if (claimed) return { leaseEndsAt };
      if (Date.now() >= deadline) {
        return yield* Effect.fail(
          new Error(
            "Timed out waiting for another runtime instance to finish refreshing subscription credentials",
          ),
        );
      }
      yield* attempt(() =>
        sleepWithSignal(
          REFRESH_CLAIM_POLL_INTERVAL_MS + Math.floor(Math.random() * 150),
          params.shutdownSignal,
        ),
      );
      const observed = yield* params.storage.getConnectionCredential(
        params.userId,
        params.connectionId,
      );
      if (observed.connection.status !== "connected") {
        return yield* Effect.fail(
          new Error(
            `${observed.connection.provider} connection requires authentication`,
          ),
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
        return { leaseEndsAt, adopted: observed };
      }
    }
  });
}

export function releaseRefresh(
  params: Pick<LockedRefreshParams, "userId" | "connectionId"> & {
    storage: Pick<AiRuntimeStorageInterface, "releaseSubscriptionRefresh">;
  },
  claimToken: string,
): Effect.Effect<void> {
  return params.storage
    .releaseSubscriptionRefresh({
      userId: params.userId,
      connectionId: params.connectionId,
      claimToken,
    })
    .pipe(
      Effect.catch((releaseError) =>
        Effect.sync(() =>
          console.warn(
            "[provider-runtime] subscription_credential_refresh_release_failed",
            {
              connectionId: params.connectionId,
              reason:
                releaseError instanceof Error
                  ? releaseError.message
                  : String(releaseError),
            },
          ),
        ),
      ),
    );
}

function refreshClaimedCredential(
  params: LockedRefreshParams & { claimToken: string; leaseEndsAt: number },
): Effect.Effect<RefreshSubscriptionConnectionResult, unknown> {
  return Effect.gen(function* () {
    let latest = yield* params.storage.getConnectionCredential(
      params.userId,
      params.connectionId,
    );
    if (
      latest.connection.userId !== params.userId ||
      latest.connection.id !== params.connectionId
    ) {
      return yield* Effect.fail(
        new Error("Subscription credential account mismatch"),
      );
    }
    const provider = latest.connection.provider;
    if (
      latest.connection.authMode !== "subscription" ||
      (provider !== "claude" && provider !== "codex")
    ) {
      return { credential: latest, refreshed: false };
    }
    if (latest.connection.status !== "connected") {
      return yield* Effect.fail(
        new Error(`${provider} connection requires authentication`),
      );
    }

    const save = (refreshedCredential: string, retryUntil: number) =>
      saveRefreshedCredential({
        storage: params.storage,
        files: params.files,
        leaseToken: params.claimToken,
        retryUntil,
        provider,
        latest,
        refreshedCredential,
      });
    const unsaved = yield* readUnsavedCredential(params.files, latest);
    if (unsaved !== undefined) {
      latest = yield* save(
        unsaved,
        params.leaseEndsAt - PROVIDER_REFRESH_RESERVE_MS,
      );
      console.warn("[provider-runtime] subscription_credential_recovered", {
        connectionId: params.connectionId,
        provider,
        version: latest.credentialVersion,
      });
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

    // From here on the refresh ends with its save, also during a shutdown.
    yield* checkRunning(params.shutdownSignal);
    console.warn("[provider-runtime] subscription_credential_refresh_started", {
      connectionId: params.connectionId,
      provider,
      version: latest.credentialVersion,
      forced: params.force,
      keepAlive: params.keepAliveAfterMs !== undefined,
      expiresAt: subscriptionCredentialExpiresAt(provider, latest.credential),
    });
    const { credential, credentialVersion } = latest;
    // An interruption between the answer and the save would lose the token.
    const committed = yield* Effect.uninterruptibleMask((restore) =>
      restore(
        params.refresher.refresh({
          provider,
          credential,
        }),
      ).pipe(
        Effect.catch((error) =>
          rejectFailedRefresh({
            ...params,
            provider,
            credentialVersion,
            error,
          }),
        ),
        Effect.flatMap((refreshed) => save(refreshed, params.leaseEndsAt)),
      ),
    );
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
  });
}

/** Marks the connection for a new sign-in when the provider rejected the token. */
function rejectFailedRefresh(
  params: Pick<LockedRefreshParams, "storage" | "userId" | "connectionId"> & {
    claimToken: string;
    provider: "claude" | "codex";
    credentialVersion: number;
    error: unknown;
  },
): Effect.Effect<never, unknown> {
  return Effect.gen(function* () {
    const { error } = params;
    const authFailure = subscriptionAuthenticationFailure(error);
    console.warn("[provider-runtime] subscription_credential_refresh_failed", {
      connectionId: params.connectionId,
      provider: params.provider,
      version: params.credentialVersion,
      authenticationFailure: Boolean(authFailure),
      reason: error instanceof Error ? error.message : String(error),
    });
    if (!authFailure) return yield* Effect.fail(error);
    yield* params.storage.updateSubscriptionAuthWork({
      userId: params.userId,
      connectionId: params.connectionId,
      leaseToken: params.claimToken,
      action: "invalidate",
      expectedVersion: params.credentialVersion,
    });
    return yield* Effect.fail(new Error(authFailure, { cause: error }));
  });
}
