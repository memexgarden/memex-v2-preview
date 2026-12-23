import type { XFeedSyncDeps } from "./x-feed-sync";
import type { XKeySourceDeps } from "./x-key-source";
import type {
  SaveXSyncBatch,
  XSyncApiServiceInterface,
  XSyncFeed,
} from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import { describeError } from "./x-sync-items";
import { authorize } from "./x-key-source";
import { getEnabledFeeds } from "./x-feed-settings";
import {
  syncFoldersIfDue,
  syncOwnPosts,
  syncPostFeed,
  syncProfileFeed,
} from "./x-feed-sync";

const LIKES_MIN_PAGE_SIZE = 5;

type XSyncRunDeps = XKeySourceDeps &
  XFeedSyncDeps & {
    services: {
      xSync: Pick<XSyncApiServiceInterface, "listBookmarks" | "listLikedPosts">;
    };
    storage: {
      xSync: Pick<
        XSyncStorageInterface,
        "claimConnection" | "completeSync" | "failSync" | "takeResyncRequest"
      >;
    };
  };

export async function runClaimedSync(
  deps: XSyncRunDeps,
  {
    connection,
    feeds,
    saveBatch,
  }: {
    connection: XSyncConnection;
    feeds: XSyncFeed[];
    saveBatch: SaveXSyncBatch;
  },
): Promise<number> {
  const savedCount = await syncConnection(deps, {
    connection,
    feeds,
    saveBatch,
  });
  const repeat = await deps.storage.xSync.takeResyncRequest(connection.userId);
  if (!repeat) {
    return savedCount;
  }
  const reclaimed = await deps.storage.xSync.claimConnection(connection.userId);
  if (!reclaimed) {
    return savedCount;
  }
  return (
    savedCount +
    (await syncConnection(deps, {
      connection: reclaimed,
      feeds,
      saveBatch,
    }))
  );
}

async function syncConnection(
  deps: XSyncRunDeps,
  {
    connection,
    feeds,
    saveBatch,
  }: {
    connection: XSyncConnection;
    feeds: XSyncFeed[];
    saveBatch: SaveXSyncBatch;
  },
): Promise<number> {
  try {
    const auth = await authorize(deps, connection);
    const enabled = await getEnabledFeeds(deps, connection.userId);
    const wanted = feeds.filter((feed) => enabled.includes(feed));
    let savedCount = 0;
    let postsSinceId: string | undefined;
    let newBookmarks = false;

    if (wanted.includes("bookmark")) {
      const saved = await syncPostFeed(deps, {
        connection,
        feed: "bookmark",
        saveBatch,
        minPageSize: 1,
        list: (page) =>
          deps.services.xSync.listBookmarks({
            auth,
            xUserId: connection.xUserId,
            ...page,
          }),
      });
      savedCount += saved;
      newBookmarks = saved > 0;
    }
    if (wanted.includes("like")) {
      savedCount += await syncPostFeed(deps, {
        connection,
        feed: "like",
        saveBatch,
        minPageSize: LIKES_MIN_PAGE_SIZE,
        list: (page) =>
          deps.services.xSync.listLikedPosts({
            auth,
            xUserId: connection.xUserId,
            ...page,
          }),
      });
    }
    if (wanted.includes("post") || wanted.includes("retweet")) {
      const result = await syncOwnPosts(deps, {
        connection,
        auth,
        wanted,
        saveBatch,
      });
      savedCount += result.savedCount;
      postsSinceId = result.newestId;
    }
    for (const feed of ["following", "follower"] as const) {
      if (wanted.includes(feed)) {
        savedCount += await syncProfileFeed(deps, {
          connection,
          auth,
          feed,
          saveBatch,
        });
      }
    }

    const folderSyncedAt = await syncFoldersIfDue(deps, {
      connection,
      auth,
      newBookmarks,
      bookmarksEnabled: wanted.includes("bookmark"),
    });
    await deps.storage.xSync.completeSync({
      userId: connection.userId,
      postsSinceId,
      folderSyncedAt,
    });
    return savedCount;
  } catch (error) {
    await deps.storage.xSync.failSync({
      userId: connection.userId,
      errorMessage: describeError(error),
    });
    throw error;
  }
}
