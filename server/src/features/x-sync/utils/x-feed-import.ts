import { X_OWN_KEY_SAVE_USAGE_MICROS } from "@app/common/features/entitlements/constants";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import {
  X_SYNC_IMPORT_FEEDS,
  type XSyncImportFeed,
  type XSyncImportFeedState,
} from "@app/common/features/x-sync/types";
import type { SaveXSyncBatch, XAuth, XSyncApiServiceInterface } from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { UserXApiAccess } from "~/features/twitter/types";
import {
  buildOwnPostItems,
  buildPostItem,
  buildProfileItem,
  describeError,
  toOwnKeyAuth,
} from "./x-sync-items";
import { XSyncInsufficientCreditsError } from "./x-sync-insufficient-credits-error";
import {
  getSpecialTag,
  saveItems,
  type SpecialTagDeps,
} from "./x-sync-items-save";
import { enableFeed, type XFeedSettingsDeps } from "./x-feed-settings";

const IMPORT_PAGE_SIZE = 100;
const IMPORT_MAX_PAGES_PER_CLAIM = 10;

type XImportDeps = SpecialTagDeps &
  XFeedSettingsDeps & {
    services: {
      xSync: Pick<
        XSyncApiServiceInterface,
        | "listBookmarks"
        | "listFollowers"
        | "listFollowing"
        | "listLikedPosts"
        | "listOwnPosts"
      >;
    };
    storage: { xSync: Pick<XSyncStorageInterface, "saveImportState"> };
    isSelfHosted: boolean;
    getUsageBalanceMicros(userId: string): Promise<number>;
    resolveXApiAccess(userId: string): Promise<UserXApiAccess>;
  };

async function importPage(
  deps: XImportDeps,
  params: {
    connection: XSyncConnection;
    auth: XAuth;
    feed: XSyncImportFeed;
    paginationToken?: string;
  },
): Promise<{ items: SaveContentItemInput[]; nextToken?: string }> {
  const { connection, auth, feed, paginationToken } = params;
  const page = {
    auth,
    xUserId: connection.xUserId,
    maxResults: IMPORT_PAGE_SIZE,
    paginationToken,
  };

  if (feed === "following" || feed === "follower") {
    const tag = await getSpecialTag(deps, connection.userId, feed);
    const result =
      feed === "following"
        ? await deps.services.xSync.listFollowing(page)
        : await deps.services.xSync.listFollowers(page);
    return {
      items: result.profiles.map((profile) =>
        buildProfileItem(profile, [tag.id]),
      ),
      nextToken: result.nextToken,
    };
  }

  if (feed === "post") {
    const postTag = await getSpecialTag(deps, connection.userId, "post");
    const retweetTag = await getSpecialTag(deps, connection.userId, "retweet");
    const result = await deps.services.xSync.listOwnPosts(page);
    return {
      items: buildOwnPostItems({
        posts: result.posts,
        includes: result.includes,
        postTagId: postTag.id,
        retweetTagId: retweetTag.id,
      }),
      nextToken: result.nextToken,
    };
  }

  const tag = await getSpecialTag(deps, connection.userId, feed);
  const result =
    feed === "bookmark"
      ? await deps.services.xSync.listBookmarks(page)
      : await deps.services.xSync.listLikedPosts(page);
  return {
    items: result.posts.flatMap((post) => {
      const item = buildPostItem({
        post,
        includes: result.includes,
        tagIds: [tag.id],
      });
      return item ? [item] : [];
    }),
    nextToken: result.nextToken,
  };
}

async function assertImportCredits(
  deps: XImportDeps,
  userId: string,
  itemCount: number,
): Promise<void> {
  if (deps.isSelfHosted) {
    return;
  }

  const requiredMicros = itemCount * X_OWN_KEY_SAVE_USAGE_MICROS;
  if ((await deps.getUsageBalanceMicros(userId)) < requiredMicros) {
    throw new XSyncInsufficientCreditsError();
  }
}

export async function runImportForConnection(
  deps: XImportDeps,
  connection: XSyncConnection,
  saveBatch: SaveXSyncBatch,
): Promise<number> {
  const importState = { ...connection.importState };
  const feed = X_SYNC_IMPORT_FEEDS.find((candidate) => {
    const status = importState[candidate]?.status;
    return status === "queued" || status === "running";
  });
  if (!feed) {
    await deps.storage.xSync.saveImportState({
      userId: connection.userId,
      importState,
      releaseLease: true,
    });
    return 0;
  }

  let state: XSyncImportFeedState = {
    ...importState[feed]!,
    status: "running",
  };
  let processed = 0;
  try {
    const auth = toOwnKeyAuth(
      await deps.resolveXApiAccess(connection.userId),
    ).user;
    for (let page = 0; page < IMPORT_MAX_PAGES_PER_CLAIM; page += 1) {
      const { items, nextToken } = await importPage(deps, {
        connection,
        auth,
        feed,
        paginationToken: state.paginationToken,
      });
      await assertImportCredits(deps, connection.userId, items.length);
      await saveItems({
        userId: connection.userId,
        items,
        saveBatch,
      });
      processed += items.length;
      state = {
        status: nextToken ? "running" : "completed",
        paginationToken: nextToken,
        processedCount: state.processedCount + items.length,
      };
      importState[feed] = state;
      await deps.storage.xSync.saveImportState({
        userId: connection.userId,
        importState,
      });
      if (!nextToken) {
        if (feed === "following" || feed === "follower") {
          await enableFeed(deps, connection.userId, feed);
        }
        break;
      }
    }
  } catch (error) {
    importState[feed] = {
      ...state,
      status: "failed",
      errorMessage: describeError(error).slice(0, 500),
    };
    await deps.storage.xSync.saveImportState({
      userId: connection.userId,
      importState,
    });
  }

  await deps.storage.xSync.saveImportState({
    userId: connection.userId,
    importState,
    releaseLease: true,
  });
  return processed;
}
