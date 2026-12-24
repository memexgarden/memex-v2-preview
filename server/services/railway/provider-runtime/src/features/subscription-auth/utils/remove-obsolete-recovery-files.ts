import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import type {
  AiRuntimeStorageInterface,
  SubscriptionCredentialFilesInterface,
  SubscriptionCredentialWork,
} from "../../provider-state/types";
import {
  REFRESH_CLAIM_LEASE_SECONDS,
  releaseRefresh,
} from "./locked-subscription-refresh";
import {
  failureCategory,
  recoveryFileVersion,
} from "./save-refreshed-credential";
import { attempt } from "./subscription-credential-helpers";

interface RecoveryCleanupParams {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "claimSubscriptionRefresh"
    | "getConnectionCredential"
    | "listConnections"
    | "releaseSubscriptionRefresh"
  >;
  files: Pick<
    SubscriptionCredentialFilesInterface,
    "directory" | "list" | "remove"
  >;
  /** A refresh of this process can still need the file of its connection. */
  isRefreshing: (connectionId: string) => boolean;
  signal: AbortSignal;
}

/**
 * Deletes the recovery files that no refresh can use any more. A disconnect
 * can run on another replica or while this runtime is stopped, so the files
 * are compared with the database.
 */
export function removeObsoleteRecoveryFiles(
  params: RecoveryCleanupParams,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    for (const work of yield* params.files.list()) {
      if (params.signal.aborted) return;
      const version = recoveryFileVersion(work.workId);
      if (version === undefined) continue;
      yield* removeIfObsolete(params, work, version).pipe(
        Effect.catch((error) => reportFailure(error, work.connectionId)),
      );
    }
  }).pipe(Effect.catch((error) => reportFailure(error)));
}

function removeIfObsolete(
  params: RecoveryCleanupParams,
  work: SubscriptionCredentialWork,
  version: number,
): Effect.Effect<void, unknown> {
  const { storage, files } = params;
  const { userId, connectionId, workId } = work;
  const remove = Effect.suspend(() =>
    params.isRefreshing(connectionId)
      ? Effect.void
      : attempt(() =>
          files.remove(files.directory(userId, connectionId, workId)),
        ),
  );
  return Effect.gen(function* () {
    // The list has no revoked connections. Only a successful answer without
    // the connection proves that it is gone. A failed read keeps the file.
    const connections = yield* attempt(() => storage.listConnections(userId));
    // The database refuses a claim and each save for a gone connection, so a
    // refresh that another process still runs cannot use its file either.
    if (!connections.some(({ id }) => id === connectionId))
      return yield* remove;

    const claimToken = randomUUID();
    const { claimed } = yield* attempt(() =>
      storage.claimSubscriptionRefresh({
        userId,
        connectionId,
        claimToken,
        leaseSeconds: REFRESH_CLAIM_LEASE_SECONDS,
      }),
    );
    if (!claimed) return;
    yield* Effect.gen(function* () {
      const stored = yield* attempt(() =>
        storage.getConnectionCredential(userId, connectionId),
      );
      if (
        stored.connection.status !== "connected" ||
        version < stored.credentialVersion
      )
        yield* remove;
    }).pipe(
      Effect.ensuring(
        releaseRefresh({ storage, userId, connectionId }, claimToken),
      ),
    );
  });
}

function reportFailure(
  error: unknown,
  connectionId?: string,
): Effect.Effect<void> {
  return Effect.sync(() =>
    console.warn(
      "[provider-runtime] subscription_credential_recovery_cleanup_failed",
      { connectionId, reason: failureCategory(error) },
    ),
  );
}
