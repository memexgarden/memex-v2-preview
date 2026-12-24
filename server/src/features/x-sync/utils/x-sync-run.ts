import { Effect } from "effect";
import { attempt, attemptWrite, databaseStep } from "../../core/utils/attempt";
import { onStop } from "../../core/utils/stop-within";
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
        | "claimConnection"
        | "completeSync"
        | "releaseClaim"
        | "takeResyncRequest"
      >;
    };
  };

interface SyncParams {
  connection: XSyncConnection;
  feeds: XSyncFeed[];
  saveBatch: SaveXSyncBatch;
}

/**
 * Works on connections that this process claims for it. A stop gives the
 * claims back, so that the next start does the sync at once, and not after
 * the lease or on the next day.
 */
export function withClaims<A>(
  deps: XSyncRunDeps,
  claim: Effect.Effect<XSyncConnection[], unknown>,
  use: (claimed: XSyncConnection[]) => Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const claimed = yield* claim;
      return yield* onStop(restore(use(claimed)), () =>
        Effect.forEach(
          claimed,
          (connection) =>
            undoAtStop(deps, connection.userId, () =>
              deps.storage.xSync.releaseClaim(connection),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      );
    }),
  );
}

/** A write that takes back what a stopped sync began. */
export function undoAtStop(
  deps: Pick<XSyncRunDeps, "services">,
  userId: string,
  write: () => Promise<void>,
): Effect.Effect<void> {
  return databaseStep(write).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.logger.warn(
          "[x-sync] Could not give a stopped connection back",
          { userId, error },
        );
      }),
    ),
  );
}

function claimOne(
  deps: XSyncRunDeps,
  userId: string,
): Effect.Effect<XSyncConnection[], unknown> {
  return attempt(() => deps.storage.xSync.claimConnection(userId)).pipe(
    Effect.map((claimed) => (claimed ? [claimed] : [])),
  );
}

/** Claims one connection and syncs it, unless another process has it. */
export function claimAndSync<A>(
  deps: XSyncRunDeps,
  userId: string,
  sync: (claimed: XSyncConnection) => Effect.Effect<A, unknown>,
): Effect.Effect<A | null, unknown> {
  return withClaims(deps, claimOne(deps, userId), ([claimed]) =>
    claimed ? sync(claimed) : Effect.succeed(null),
  );
}

export function runClaimedSync(
  deps: XSyncRunDeps,
  params: SyncParams,
): Effect.Effect<number, unknown> {
  const { userId } = params.connection;
  return Effect.gen(function* () {
    const savedCount = yield* syncConnection(deps, params);
    const requested = attempt(() =>
      deps.storage.xSync.takeResyncRequest(userId),
    ).pipe(
      Effect.flatMap((taken) =>
        taken ? claimOne(deps, userId) : Effect.succeed([]),
      ),
    );
    const resyncedCount = yield* withClaims(deps, requested, ([connection]) =>
      connection
        ? syncConnection(deps, { ...params, connection })
        : Effect.succeed(0),
    );
    return savedCount + resyncedCount;
  });
}

function syncConnection(
  deps: XSyncRunDeps,
  params: SyncParams,
): Effect.Effect<number, unknown> {
  return syncFeeds(deps, params).pipe(
    Effect.catchDefect((defect) => Effect.fail(defect)),
    Effect.tapError((error) =>
      recordSyncFailure(deps, params.connection.userId, error),
    ),
  );
}

function syncFeeds(
  deps: XSyncRunDeps,
  { connection, feeds, saveBatch }: SyncParams,
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    const auth = yield* authorize(deps, connection);
    const enabled = yield* getEnabledFeeds(deps, connection.userId);
    const wanted = feeds.filter((feed) => enabled.includes(feed));
    let savedCount = 0;
    let postsSinceId: string | undefined;

    if (wanted.includes("bookmark")) {
      savedCount += yield* syncPostFeed(deps, {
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
    }
    if (wanted.includes("like")) {
      savedCount += yield* syncPostFeed(deps, {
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
      const result = yield* syncOwnPosts(deps, {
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
        savedCount += yield* syncProfileFeed(deps, {
          connection,
          auth,
          feed,
          saveBatch,
        });
      }
    }

    const folderSyncedAt = yield* syncFoldersIfDue(deps, {
      connection,
      auth,
      bookmarksEnabled: wanted.includes("bookmark"),
    });
    yield* attemptWrite(() =>
      deps.storage.xSync.completeSync({
        userId: connection.userId,
        postsSinceId,
        folderSyncedAt,
      }),
    );
    return savedCount;
  });
}
