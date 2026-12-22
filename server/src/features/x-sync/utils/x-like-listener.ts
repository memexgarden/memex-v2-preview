import type { XAuth, XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { UserXApiAccess } from "~/features/twitter/types";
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

export async function subscribeOnOwnApp(
  deps: LikeListenerDeps,
  connection: XSyncConnection,
): Promise<string> {
  const ownAuth = toOwnKeyAuth(await deps.resolveXApiAccess(connection.userId));
  const webhookKey = connection.ownWebhookKey ?? generateWebhookKey();
  let webhookId = connection.ownWebhookId;
  if (!webhookId) {
    // Stored first: X checks the URL before registration returns.
    await deps.storage.xSync.setOwnWebhook({
      userId: connection.userId,
      webhookId: null,
      webhookKey,
    });
    const url = `${deps.webhookBaseUrl}/${webhookKey}`;
    webhookId =
      (await deps.services.xSync.listWebhooks(ownAuth.app)).find(
        (webhook) => webhook.url === url,
      )?.id ??
      (await deps.services.xSync.createWebhook({
        appAuth: ownAuth.app,
        url,
      }));
    await deps.storage.xSync.setOwnWebhook({
      userId: connection.userId,
      webhookId,
      webhookKey,
    });
  }

  return deps.services.xSync.createLikeSubscription({
    auth: ownAuth.user,
    xUserId: connection.xUserId,
    webhookId,
  });
}

async function ownAppAuth(
  deps: Pick<LikeListenerDeps, "resolveXApiAccess">,
  connection: XSyncConnection,
): Promise<XAuth> {
  return toOwnKeyAuth(await deps.resolveXApiAccess(connection.userId)).app;
}

export async function deleteLikeSubscription(
  deps: LikeListenerDeps,
  connection: XSyncConnection,
): Promise<void> {
  if (!connection.likeSubscriptionId) {
    return;
  }
  await deps.services.xSync.deleteSubscription({
    subscriptionId: connection.likeSubscriptionId,
    ...(connection.authMode === "own_keys"
      ? { appAuth: await ownAppAuth(deps, connection) }
      : {}),
  });
  await deps.storage.xSync.setLikeSubscriptionId({
    userId: connection.userId,
    subscriptionId: null,
  });
}

// Removes the subscription and, for own keys, the webhook on the user's
// app. Must run while the keys that created them are still saved.
export async function releaseLikeListener(
  deps: LikeListenerDeps,
  connection: XSyncConnection,
): Promise<void> {
  await deleteLikeSubscription(deps, connection);
  if (connection.authMode === "own_keys" && connection.ownWebhookId) {
    await deps.services.xSync.deleteWebhook({
      appAuth: await ownAppAuth(deps, connection),
      webhookId: connection.ownWebhookId,
    });
  }
  if (connection.ownWebhookId || connection.ownWebhookKey) {
    await deps.storage.xSync.setOwnWebhook({
      userId: connection.userId,
      webhookId: null,
      webhookKey: null,
    });
  }
}
