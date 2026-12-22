import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import type { UserXApiAccess } from "../../twitter/types";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import { XSyncLogic } from "../logic/x-sync-logic";
import { type SaveXSyncBatch } from "../types";
import type { XSyncConnection } from "../storage/x-sync-storage";

export const NOW = "2026-03-01T00:00:00.000Z";

export const ownKeys = {
  source: "own_keys",
  keys: {
    bearerToken: "own-bearer",
    oauth1: {
      apiKey: "key",
      apiKeySecret: "key-secret",
      accessToken: "token",
      accessTokenSecret: "token-secret",
    },
  },
} satisfies UserXApiAccess;

export function connectionOf(
  values: Partial<XSyncConnection> = {},
): XSyncConnection {
  return {
    userId: "reader",
    xUserId: "x-1",
    xUsername: "reader_x",
    authMode: "memex",
    refreshToken: "refresh-1",
    status: "connected",
    likeSubscriptionId: null,
    ownWebhookId: null,
    ownWebhookKey: null,
    postsSinceId: "100",
    baselineIds: {},
    importState: {},
    connectedAt: "2026-02-01T00:00:00.000Z",
    lastMemexActiveAt: "2026-02-28T00:00:00.000Z",
    lastFolderSyncAt: "2026-02-28T00:00:00.000Z",
    pausedAt: null,
    lastSuccessAt: null,
    lastErrorMessage: null,
    ...values,
  };
}

const page = { posts: [], includes: {} };

/**
 * The X sync Logic with a stored connection. The writes of the storage change
 * `world.connection`, and `answers` replaces single answers of X or of the
 * storage by path.
 */
export function createXSyncWorld({
  connection = null,
  enabled = [],
  access = { source: "memex" },
  answers = {},
  isSelfHosted = false,
  balanceMicros = 1_000_000_000,
  saveBatch,
}: {
  connection?: XSyncConnection | null;
  enabled?: string[];
  access?: UserXApiAccess;
  answers?: Record<string, unknown>;
  isSelfHosted?: boolean;
  balanceMicros?: number;
  saveBatch?: SaveXSyncBatch;
} = {}) {
  const events: RecordedCall[] = [];
  const saved: SaveContentItemInput[][] = [];
  const world = { connection, enabled, access };
  const update = (values: Partial<XSyncConnection>) => {
    if (world.connection) {
      world.connection = { ...world.connection, ...values };
    }
  };
  const recorded = createRecordedDeps({
    events,
    answers: {
      "storage.user.getUserSettingsForSettingsRoute": () => ({
        xIntegration: {
          mode: "kept",
          config: { enabledSaveTypes: world.enabled, other: "kept" },
        },
      }),
      "storage.user.updateUserSettings": undefined,
      "storage.pageInteractions.getOrCreateSpecialTagByType": (
        _userId: string,
        type: string,
      ) => ({ id: `tag-${type}` }),
      "storage.pageInteractions.upsertExternalTagEntity": (tag: {
        external_id: string;
      }) => ({ id: `tag-folder-${tag.external_id}` }),
      "storage.xSync.getConnection": () => world.connection,
      "storage.xSync.getConnectionByXUserId": () => world.connection,
      "storage.xSync.saveConnection": (values: Partial<XSyncConnection>) => {
        world.connection = connectionOf(values);
      },
      "storage.xSync.deleteConnection": () => {
        world.connection = null;
      },
      "storage.xSync.setAuthMode": update,
      "storage.xSync.saveRefreshToken": update,
      "storage.xSync.setLikeSubscriptionId": (params: {
        subscriptionId: string | null;
      }) => update({ likeSubscriptionId: params.subscriptionId }),
      "storage.xSync.setOwnWebhook": (params: {
        webhookId: string | null;
        webhookKey: string | null;
      }) =>
        update({
          ownWebhookId: params.webhookId,
          ownWebhookKey: params.webhookKey,
        }),
      "storage.xSync.setPaused": (params: { paused: boolean }) =>
        update({ pausedAt: params.paused ? NOW : null }),
      "storage.xSync.saveImportState": (params: {
        importState: XSyncConnection["importState"];
      }) => update({ importState: params.importState }),
      "storage.xSync.touchActivity": undefined,
      "storage.xSync.completeSync": undefined,
      "storage.xSync.failSync": undefined,
      "storage.xSync.takeResyncRequest": false,
      "storage.xSync.claimConnection": () => world.connection,
      "storage.xSync.claimDueConnections": [],
      "storage.xSync.listConnectionsToPause": [],
      "storage.xSync.listPausedConnections": [],
      "storage.xSync.findTaggedExternalIds": [],
      "storage.xSync.tagLibraryPosts": undefined,
      "services.logger.warn": undefined,
      "services.xSync.getAccount": {
        id: "x-1",
        username: "reader_x",
        followersCount: 4,
        followingCount: 3,
        likeCount: 2,
        postCount: 1,
      },
      "services.xSync.refreshAccessToken": {
        accessToken: "access-2",
        refreshToken: "refresh-2",
      },
      "services.xSync.listBookmarks": page,
      "services.xSync.listLikedPosts": page,
      "services.xSync.listOwnPosts": page,
      "services.xSync.listFollowing": { profiles: [] },
      "services.xSync.listFollowers": { profiles: [] },
      "services.xSync.listBookmarkFolders": [],
      "services.xSync.createLikeSubscription": "subscription-1",
      "services.xSync.deleteSubscription": undefined,
      "services.xSync.listWebhooks": [],
      "services.xSync.createWebhook": "webhook-1",
      "services.xSync.deleteWebhook": undefined,
      resolveXApiAccess: () => Promise.resolve(world.access),
      getUsageBalanceMicros: Promise.resolve(balanceMicros),
      ...answers,
    },
    values: {
      isSelfHosted,
      webhookId: "memex-webhook",
      webhookBaseUrl: "https://memex.example/x-sync-webhook",
    },
  });
  const save: SaveXSyncBatch =
    saveBatch ??
    ((params) => {
      saved.push(params.items);
      return Promise.resolve({
        results: params.items.map(() => ({ ok: true })),
      } as never);
    });
  const logic = new XSyncLogic(recorded.deps);

  return {
    ...recorded,
    world,
    logic,
    save,
    /** The saved items of each batch as "<id> <tags>". */
    saved: () =>
      saved.map((items) =>
        items.map(
          (item) =>
            `${(item.data as { external_id: string }).external_id} ${item.tag_ids?.join(",")}`,
        ),
      ),
    batches: saved,
    manage: (input: Parameters<XSyncLogic["manage"]>[0]["input"]) =>
      logic.manage({ input, userId: "reader", saveBatch: save }),
    /** The calls that change X or the storage, in order. */
    writes: () =>
      events
        .filter(
          ({ path }) =>
            !/\.(get|list|find|claim|take)[A-Z]|^(resolve|get)[A-Z]/.test(path),
        )
        .map(({ path, args }) => [path.split(".").at(-1), ...args]),
  };
}
