import type { XAuth, XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import { toOwnKeyAuth } from "./x-sync-items";
import {
  releaseLikeListener,
  subscribeOnOwnApp,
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
export async function applyKeySource(
  deps: XKeySourceDeps,
  userId: string,
): Promise<void> {
  const connection = await deps.storage.xSync.getConnection(userId);
  if (!connection) {
    return;
  }

  const access = await deps.resolveXApiAccess(userId);
  if (access.source === "own_keys") {
    if (connection.authMode !== "own_keys") {
      const ownAuth = toOwnKeyAuth(access);
      const account = await deps.services.xSync.getAccount(ownAuth.user);
      if (account.id !== connection.xUserId) {
        throw new XSyncCredentialsError(
          `Your X API keys belong to @${account.username}, but X sync is connected to @${
            connection.xUsername ?? connection.xUserId
          }. Disconnect X sync and connect again.`,
        );
      }
      await releaseLikeListener(deps, connection);
      await deps.storage.xSync.setAuthMode({
        userId,
        authMode: "own_keys",
      });
    }
  } else if (connection.authMode !== "memex") {
    // The keys are gone, so the listener on the user's app can no
    // longer be removed from here; beforeOwnKeysChange removes it.
    if (!connection.refreshToken) {
      // Connected with own keys only, so there is no Memex sign-in
      // to continue with.
      await deps.storage.xSync.deleteConnection(userId);
      return;
    }
    await deps.storage.xSync.setLikeSubscriptionId({
      userId,
      subscriptionId: null,
    });
    await deps.storage.xSync.setOwnWebhook({
      userId,
      webhookId: null,
      webhookKey: null,
    });
    await deps.storage.xSync.setAuthMode({
      userId,
      authMode: "memex",
    });
  }
  await reconcileLikeSubscription(deps, userId);
}

export async function authorize(
  deps: XKeySourceDeps,
  connection: XSyncConnection,
): Promise<XAuth> {
  const access = await deps.resolveXApiAccess(connection.userId);
  const expectedMode = access.source === "own_keys" ? "own_keys" : "memex";
  if (connection.authMode !== expectedMode) {
    await applyKeySource(deps, connection.userId);
    connection.authMode = expectedMode;
    // The step above can use up the refresh token.
    connection.refreshToken = await readRefreshToken(deps, connection.userId);
  }
  if (access.source === "own_keys") {
    return toOwnKeyAuth(access).user;
  }
  if (!connection.refreshToken) {
    throw new XSyncCredentialsError("X connection has no refresh token");
  }

  const refreshed = await refreshAccessToken(
    deps,
    connection.userId,
    connection.refreshToken,
  );
  // X refresh tokens are single use, so the new one is stored first.
  if (refreshed.refreshToken) {
    await deps.storage.xSync.saveRefreshToken({
      userId: connection.userId,
      refreshToken: refreshed.refreshToken,
    });
  }
  return { kind: "oauth2", accessToken: refreshed.accessToken };
}

async function readRefreshToken(
  deps: XKeySourceDeps,
  userId: string,
): Promise<string | null> {
  return (await deps.storage.xSync.getConnection(userId))?.refreshToken ?? null;
}

async function refreshAccessToken(
  deps: XKeySourceDeps,
  userId: string,
  refreshToken: string,
) {
  try {
    return await deps.services.xSync.refreshAccessToken(refreshToken);
  } catch (error) {
    // Two operations of one user can read the same single-use token. The later
    // one is refused although the user's sign-in is still valid.
    const latest = isCredentialsFailure(error)
      ? await readRefreshToken(deps, userId)
      : null;
    if (!latest || latest === refreshToken) {
      throw error;
    }
    return deps.services.xSync.refreshAccessToken(latest);
  }
}

// The like listener lives on the app whose keys the connection uses:
// Memex's webhook for Memex keys, a webhook on the user's own app for own
// keys, so X bills each event to that app.
export async function reconcileLikeSubscription(
  deps: XKeySourceDeps,
  userId: string,
): Promise<void> {
  const connection = await deps.storage.xSync.getConnection(userId);
  if (!connection?.enabled) {
    return;
  }

  const wantsLikes =
    !connection.pausedAt &&
    (await getEnabledFeeds(deps, userId)).includes("like");
  if (wantsLikes && !connection.likeSubscriptionId) {
    const subscriptionId =
      connection.authMode === "own_keys"
        ? await subscribeOnOwnApp(deps, connection)
        : await deps.services.xSync.createLikeSubscription({
            auth: await authorize(deps, connection),
            xUserId: connection.xUserId,
            webhookId: deps.webhookId,
          });
    await deps.storage.xSync.setLikeSubscriptionId({
      userId,
      subscriptionId,
    });
  } else if (!wantsLikes && connection.likeSubscriptionId) {
    await deleteLikeSubscription(deps, connection);
  }
}
