import { Effect } from "effect";
import { fromPromise } from "./from-promise";
import type { XFeedSyncDeps } from "./x-feed-sync";
import type { XKeySourceDeps } from "./x-key-source";
import type {
  SaveXSyncBatch,
  XSyncApiServiceInterface,
  XSyncFeed,
} from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import { recordSyncFailure, type XSyncFailureDeps } from "./x-sync-failure";
import { authorize } from "./x-key-source";
import { getEnabledFeeds } from "./x-feed-settings";
import {
  syncFoldersIfDue,
  syncOwnPosts,
  syncPostFeed,
  syncProfileFeed,
} from "./x-feed-sync";

const LIKES_MIN_PAGE_SIZE = 5;

export type XSyncRunDeps = XKeySourceDeps &
  XSyncFailureDeps &
  XFeedSyncDeps & {
    services: {
      xSync: Pick<XSyncApiServiceInterface, "listBookmarks" | "listLikedPosts">;
    };
    storage: {
      xSync: Pick<
        XSyncStorageInterface,
        "claimConnection" | "completeSync" | "takeResyncRequest"
      >;
    };
  };

interface SyncParams {
  connection: XSyncConnection;
  feeds: XSyncFeed[];
  saveBatch: SaveXSyncBatch;
}

export function runClaimedSync(
  deps: XSyncRunDeps,
  params: SyncParams,
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    const { userId } = params.connection;
    const savedCount = yield* syncConnection(deps, params);
    if (
      !(yield* fromPromise(() => deps.storage.xSync.takeResyncRequest(userId)))
    ) {
      return savedCount;
    }
    const connection = yield* fromPromise(() =>
      deps.storage.xSync.claimConnection(userId),
    );
    return connection
      ? savedCount + (yield* syncConnection(deps, { ...params, connection }))
      : savedCount;
  });
}

function syncConnection(
  deps: XSyncRunDeps,
  params: SyncParams,
): Effect.Effect<number, unknown> {
  return fromPromise(() => syncFeeds(deps, params)).pipe(
    Effect.tapError((error) =>
      recordSyncFailure(deps, params.connection.userId, error),
    ),
  );
}

async function syncFeeds(
  deps: XSyncRunDeps,
  { connection, feeds, saveBatch }: SyncParams,
): Promise<number> {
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
}
