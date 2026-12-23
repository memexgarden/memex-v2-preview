import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import { fromPromise } from "./from-promise";
import { failUnfinishedImports } from "./x-import-state";
import {
  deleteLikeSubscription,
  releaseLikeListener,
  type LikeListenerDeps,
} from "./x-like-listener";
import { XSyncApiError } from "./x-sync-api-error";
import { isCredentialsFailure } from "./x-sync-credentials-error";
import { describeError } from "./x-sync-items";

export type XSyncFailureDeps = LikeListenerDeps & {
  services: { logger: Pick<LoggerServiceInterface, "warn"> };
  storage: {
    xSync: Pick<
      XSyncStorageInterface,
      "failSync" | "getConnection" | "turnOff"
    >;
  };
};

/** Keeps the reason, and turns X sync off when the credentials are the reason. */
export function recordSyncFailure(
  deps: XSyncFailureDeps,
  userId: string,
  error: unknown,
): Effect.Effect<void, unknown> {
  return isCredentialsFailure(error)
    ? turnOffSync(deps, userId, error)
    : fromPromise(() =>
        deps.storage.xSync.failSync({
          userId,
          errorMessage: describeError(error),
        }),
      );
}

/** Turns X sync off for a credentials failure and passes on all others. */
export function turnOffOnCredentialsFailure(
  deps: XSyncFailureDeps,
  userId: string,
  error: unknown,
): Effect.Effect<void, unknown> {
  return isCredentialsFailure(error)
    ? turnOffSync(deps, userId, error)
    : Effect.fail(error);
}

function turnOffSync(
  deps: XSyncFailureDeps,
  userId: string,
  reason: unknown,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const connection = yield* fromPromise(() =>
      deps.storage.xSync.getConnection(userId),
    );
    if (!connection?.enabled) {
      return;
    }
    const errorMessage = describeError(reason);
    yield* fromPromise(() =>
      deps.storage.xSync.turnOff({
        userId,
        errorMessage,
        importState: failUnfinishedImports(
          connection.importState,
          errorMessage,
        ),
      }),
    );
    // X bills each like event until the subscription is gone. X can refuse this
    // with the same credentials; a reconnect or disconnect then removes it.
    yield* fromPromise(() => deleteLikeSubscription(deps, connection)).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.services.logger.warn(
            "[x-sync] Could not stop the likes listener",
            { userId, error },
          );
        }),
      ),
    );
  });
}

/**
 * Removes the listener before a reconnect, a disconnect or a key change. When
 * X sync is off because X refused the keys, the listener they created can be
 * out of reach. It must not keep the user from connecting again.
 */
export function releaseListener(
  deps: XSyncFailureDeps,
  connection: XSyncConnection,
): Effect.Effect<void, unknown> {
  return fromPromise(() => releaseLikeListener(deps, connection)).pipe(
    Effect.catch((error) => {
      if (
        connection.enabled ||
        connection.authMode !== "own_keys" ||
        !isOutOfReach(error)
      ) {
        return Effect.fail(error);
      }
      deps.services.logger.warn("[x-sync] Left a likes listener on an X app", {
        userId: connection.userId,
        error,
      });
      return fromPromise(async () => {
        const { userId } = connection;
        await deps.storage.xSync.setLikeSubscriptionId({
          userId,
          subscriptionId: null,
        });
        await deps.storage.xSync.setOwnWebhook({
          userId,
          webhookId: null,
          webhookKey: null,
        });
      });
    }),
  );
}

function isOutOfReach(error: unknown): boolean {
  return (
    isCredentialsFailure(error) ||
    (error instanceof XSyncApiError && [403, 404].includes(error.status))
  );
}
