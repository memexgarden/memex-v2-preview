import { Effect } from "effect";
import type { XAuth, XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { UserXApiAccess } from "~/features/twitter/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { toOwnKeyAuth } from "./x-sync-items";

export interface LikeListenerDeps {
  services: {
    xSync: Pick<
      XSyncApiServiceInterface,
      | "createLikeSubscription"
      | "createWebhook"
      | "deleteSubscription"
      | "deleteWebhook"
      | "listWebhooks"
    >;
  };
  storage: {
    xSync: Pick<
      XSyncStorageInterface,
      "setLikeSubscriptionId" | "setOwnWebhook"
    >;
  };
  webhookBaseUrl: string;
  resolveXApiAccess(userId: string): Promise<UserXApiAccess>;
}

function generateWebhookKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function readOwnKeyAuth(
  deps: Pick<LikeListenerDeps, "resolveXApiAccess">,
  userId: string,
): Effect.Effect<ReturnType<typeof toOwnKeyAuth>, unknown> {
  return attempt(async () =>
    toOwnKeyAuth(await deps.resolveXApiAccess(userId)),
  );
}

/** The webhook on the user's own app, and the keys to subscribe with. */
export function prepareOwnWebhook(
  deps: LikeListenerDeps,
  { userId, ownWebhookId, ownWebhookKey }: XSyncConnection,
): Effect.Effect<{ auth: XAuth; webhookId: string }, unknown> {
  return Effect.gen(function* () {
    const ownAuth = yield* readOwnKeyAuth(deps, userId);
    if (ownWebhookId) {
      return { auth: ownAuth.user, webhookId: ownWebhookId };
    }

    const webhookKey = ownWebhookKey ?? generateWebhookKey();
    const saveWebhook = (webhookId: string | null) =>
      attemptWrite(() =>
        deps.storage.xSync.setOwnWebhook({ userId, webhookId, webhookKey }),
      );
    // Stored first: X checks the URL before registration returns.
    yield* saveWebhook(null);
    const url = `${deps.webhookBaseUrl}/${webhookKey}`;
    const { xSync } = deps.services;
    const known = (yield* xSync.listWebhooks(ownAuth.app)).find(
      (webhook) => webhook.url === url,
    );
    const webhookId = yield* (
      known
        ? Effect.succeed(known.id)
        : xSync.createWebhook({ appAuth: ownAuth.app, url })
    ).pipe(Effect.tap(saveWebhook), Effect.uninterruptible);
    return { auth: ownAuth.user, webhookId };
  });
}

export function deleteLikeSubscription(
  deps: LikeListenerDeps,
  { authMode, likeSubscriptionId, userId }: XSyncConnection,
): Effect.Effect<void, unknown> {
  if (!likeSubscriptionId) {
    return Effect.void;
  }
  return Effect.gen(function* () {
    const owner =
      authMode === "own_keys"
        ? { appAuth: (yield* readOwnKeyAuth(deps, userId)).app }
        : {};
    yield* deps.services.xSync
      .deleteSubscription({ subscriptionId: likeSubscriptionId, ...owner })
      .pipe(
        Effect.andThen(
          attempt(() =>
            deps.storage.xSync.setLikeSubscriptionId({
              userId,
              subscriptionId: null,
            }),
          ),
        ),
        Effect.uninterruptible,
      );
  });
}

// Removes the subscription and, for own keys, the webhook on the user's
// app. Must run while the keys that created them are still saved.
export function releaseLikeListener(
  deps: LikeListenerDeps,
  connection: XSyncConnection,
): Effect.Effect<void, unknown> {
  const { authMode, ownWebhookId, ownWebhookKey, userId } = connection;
  return Effect.gen(function* () {
    yield* deleteLikeSubscription(deps, connection);
    if (!ownWebhookId && !ownWebhookKey) {
      return;
    }
    const deleteWebhook =
      authMode === "own_keys" && ownWebhookId
        ? deps.services.xSync.deleteWebhook({
            appAuth: (yield* readOwnKeyAuth(deps, userId)).app,
            webhookId: ownWebhookId,
          })
        : Effect.void;
    yield* deleteWebhook.pipe(
      Effect.andThen(
        attempt(() =>
          deps.storage.xSync.setOwnWebhook({
            userId,
            webhookId: null,
            webhookKey: null,
          }),
        ),
      ),
      Effect.uninterruptible,
    );
  });
}
