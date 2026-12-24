import { Effect } from "effect";
import type { XAuth, XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { toOwnKeyAuth } from "./x-sync-items";
import {
  releaseLikeListener,
  prepareOwnWebhook,
  deleteLikeSubscription,
  type LikeListenerDeps,
} from "./x-like-listener";
import {
  isCredentialsFailure,
  XSyncCredentialsError,
} from "./x-sync-credentials-error";
import { getEnabledFeeds, type XFeedSettingsDeps } from "./x-feed-settings";

export type XKeySourceDeps = LikeListenerDeps &
  XFeedSettingsDeps & {
    services: {
      xSync: Pick<
        XSyncApiServiceInterface,
        "getAccount" | "refreshAccessToken"
      >;
    };
    storage: {
      xSync: Pick<
        XSyncStorageInterface,
        | "deleteConnection"
        | "getConnection"
        | "saveRefreshToken"
        | "setAuthMode"
      >;
    };
    webhookId: string;
  };

// Keeps connection.authMode equal to the keys resolveXApiAccess picks.
export function applyKeySource(
  deps: XKeySourceDeps,
  userId: string,
): Effect.Effect<void, unknown> {
  const { xSync } = deps.storage;
  return Effect.gen(function* () {
    const connection = yield* attempt(() => xSync.getConnection(userId));
    if (!connection) {
      return;
    }

    const access = yield* attempt(() => deps.resolveXApiAccess(userId));
    if (access.source === "own_keys") {
      if (connection.authMode !== "own_keys") {
        const account = yield* deps.services.xSync.getAccount(
          toOwnKeyAuth(access).user,
        );
        if (account.id !== connection.xUserId) {
          return yield* Effect.fail(
            new XSyncCredentialsError(
              `Your X API keys belong to @${account.username}, but X sync is connected to @${
                connection.xUsername ?? connection.xUserId
              }. Disconnect X sync and connect again.`,
            ),
          );
        }
        yield* releaseLikeListener(deps, connection);
        yield* attemptWrite(() =>
          xSync.setAuthMode({ userId, authMode: "own_keys" }),
        );
      }
    } else if (connection.authMode !== "memex") {
      // The keys are gone, so the listener on the user's app can no
      // longer be removed from here; beforeOwnKeysChange removes it.
      if (!connection.refreshToken) {
        // Connected with own keys only, so there is no Memex sign-in
        // to continue with.
        yield* attemptWrite(() => xSync.deleteConnection(userId));
        return;
      }
      yield* attemptWrite(() =>
        xSync.setLikeSubscriptionId({ userId, subscriptionId: null }),
      );
      yield* attemptWrite(() =>
        xSync.setOwnWebhook({ userId, webhookId: null, webhookKey: null }),
      );
      yield* attemptWrite(() =>
        xSync.setAuthMode({ userId, authMode: "memex" }),
      );
    }
    yield* reconcileLikeSubscription(deps, userId);
  });
}

export function authorize(
  deps: XKeySourceDeps,
  connection: XSyncConnection,
): Effect.Effect<XAuth, unknown> {
  const { userId } = connection;
  return Effect.gen(function* () {
    const access = yield* attempt(() => deps.resolveXApiAccess(userId));
    const expectedMode = access.source === "own_keys" ? "own_keys" : "memex";
    if (connection.authMode !== expectedMode) {
      yield* applyKeySource(deps, userId);
      connection.authMode = expectedMode;
      // The step above can use up the refresh token.
      connection.refreshToken = yield* readRefreshToken(deps, userId);
    }
    if (access.source === "own_keys") {
      return toOwnKeyAuth(access).user;
    }
    if (!connection.refreshToken) {
      return yield* Effect.fail(
        new XSyncCredentialsError("X connection has no refresh token"),
      );
    }
    return {
      kind: "oauth2" as const,
      accessToken: yield* renewSignIn(deps, userId, connection.refreshToken),
    };
  });
}

function readRefreshToken(
  deps: XKeySourceDeps,
  userId: string,
): Effect.Effect<string | null, unknown> {
  return attempt(() => deps.storage.xSync.getConnection(userId)).pipe(
    Effect.map((connection) => connection?.refreshToken ?? null),
  );
}

/**
 * X refresh tokens are single use. A stop between the answer of X and the
 * record of the new token would end the user's sign-in.
 */
function renewSignIn(
  deps: XKeySourceDeps,
  userId: string,
  refreshToken: string,
): Effect.Effect<string, unknown> {
  const { xSync } = deps.services;
  return Effect.gen(function* () {
    const renewed = yield* xSync.refreshAccessToken(refreshToken).pipe(
      Effect.catch((error) =>
        // Two operations of one user can read the same token. The later one is
        // refused although the user's sign-in is still valid.
        (isCredentialsFailure(error)
          ? readRefreshToken(deps, userId)
          : Effect.succeed(null)
        ).pipe(
          Effect.flatMap((latest) =>
            !latest || latest === refreshToken
              ? Effect.fail(error)
              : xSync.refreshAccessToken(latest),
          ),
        ),
      ),
    );
    const next = renewed.refreshToken;
    if (next) {
      yield* attempt(() =>
        deps.storage.xSync.saveRefreshToken({ userId, refreshToken: next }),
      );
    }
    return renewed.accessToken;
  }).pipe(Effect.uninterruptible);
}

// The like listener lives on the app whose keys the connection uses:
// Memex's webhook for Memex keys, a webhook on the user's own app for own
// keys, so X bills each event to that app.
export function reconcileLikeSubscription(
  deps: XKeySourceDeps,
  userId: string,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const connection = yield* attempt(() =>
      deps.storage.xSync.getConnection(userId),
    );
    if (!connection?.enabled) {
      return;
    }

    const wantsLikes =
      !connection.pausedAt &&
      (yield* getEnabledFeeds(deps, userId)).includes("like");
    if (wantsLikes && !connection.likeSubscriptionId) {
      const listener =
        connection.authMode === "own_keys"
          ? yield* prepareOwnWebhook(deps, connection)
          : {
              auth: yield* authorize(deps, connection),
              webhookId: deps.webhookId,
            };
      yield* deps.services.xSync
        .createLikeSubscription({ ...listener, xUserId: connection.xUserId })
        .pipe(
          Effect.flatMap((subscriptionId) =>
            attempt(() =>
              deps.storage.xSync.setLikeSubscriptionId({
                userId,
                subscriptionId,
              }),
            ),
          ),
          Effect.uninterruptible,
        );
    } else if (!wantsLikes && connection.likeSubscriptionId) {
      yield* deleteLikeSubscription(deps, connection);
    }
  });
}
