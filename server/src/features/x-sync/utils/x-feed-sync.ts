import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  PrefetchedXPost,
  PrefetchedXProfile,
} from "@app/common/features/page-interactions/handlers/types";
import { X_BOOKMARK_FOLDER_TAG_TYPE } from "@app/common/features/content-tags/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import type {
  SaveXSyncBatch,
  XAuth,
  XPostPage,
  XProfilePage,
  XRawRecord,
  XSyncApiServiceInterface,
  XSyncFeed,
} from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import {
  buildOwnPostItems,
  buildPostItem,
  buildProfileItem,
  collectNewItems,
  snowflakeForNow,
} from "./x-sync-items";
import {
  getSpecialTag,
  saveItems,
  type SpecialTagDeps,
} from "./x-sync-items-save";

const MEMEX_KEY_RUN_ITEM_LIMIT = 50;
const OWN_KEY_RUN_ITEM_LIMIT = 500;
const POST_PAGE_SIZE = 100;
const MAX_POST_PAGES = 3;

const FOLDER_RESYNC_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export type XFeedSyncDeps = SpecialTagDeps & {
  services: {
    logger: Pick<LoggerServiceInterface, "warn">;
    xSync: Pick<
      XSyncApiServiceInterface,
      | "listBookmarkFolderPostIds"
      | "listBookmarkFolders"
      | "listFollowers"
      | "listFollowing"
      | "listOwnPosts"
    >;
  };
  storage: {
    pageInteractions: Pick<
      FunctionHandlerDeps["storage"]["pageInteractions"],
      "upsertExternalTagEntity"
    >;
    xSync: Pick<
      XSyncStorageInterface,
      "findTaggedExternalIds" | "tagLibraryPosts"
    >;
  };
};

function getRunItemLimit(connection: XSyncConnection): number {
  return connection.authMode === "memex"
    ? MEMEX_KEY_RUN_ITEM_LIMIT
    : OWN_KEY_RUN_ITEM_LIMIT;
}

export function syncPostFeed(
  deps: XFeedSyncDeps,
  params: {
    connection: XSyncConnection;
    feed: "bookmark" | "like";
    saveBatch: SaveXSyncBatch;
    minPageSize: number;
    list(page: {
      maxResults: number;
      paginationToken?: string;
    }): Effect.Effect<XPostPage, unknown>;
  },
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    const { connection, feed } = params;
    const tag = yield* getSpecialTag(deps, connection.userId, feed);
    const baseline = connection.baselineIds[feed] ?? [];
    const includesByPostId = new Map<string, PrefetchedXPost["includes"]>();
    const posts = yield* collectNewItems<XRawRecord>({
      logger: deps.services.logger,
      findKnownIds: (ids) =>
        attempt(() =>
          deps.storage.xSync.findTaggedExternalIds({
            tagId: tag.id,
            since: connection.connectedAt,
            externalIds: ids,
          }),
        ).pipe(
          Effect.map((tagged) => [
            ...baseline.filter((id) => ids.includes(id)),
            ...tagged,
          ]),
        ),
      limit: getRunItemLimit(connection),
      minPageSize: params.minPageSize,
      getId: (post) => (typeof post.id === "string" ? post.id : null),
      list: (page) =>
        params.list(page).pipe(
          Effect.map((result) => {
            for (const post of result.posts) {
              if (typeof post.id === "string") {
                includesByPostId.set(post.id, result.includes);
              }
            }
            return { items: result.posts, nextToken: result.nextToken };
          }),
        ),
    });

    const items = posts.toReversed().flatMap((post) => {
      const item = buildPostItem({
        post,
        includes: includesByPostId.get(post.id as string),
        tagIds: [tag.id],
      });
      return item ? [item] : [];
    });
    return yield* saveItems({
      userId: connection.userId,
      items,
      saveBatch: params.saveBatch,
    }).pipe(
      Effect.tap((savedCount) =>
        Effect.sync(() => {
          if (feed === "bookmark" && savedCount > 0) {
            // The folders of new bookmarks are read in this sync or, after a
            // stop, in the next one.
            connection.lastFolderSyncAt = null;
          }
        }),
      ),
      Effect.uninterruptible,
    );
  });
}

export function syncOwnPosts(
  deps: XFeedSyncDeps,
  {
    connection,
    auth,
    wanted,
    saveBatch,
  }: {
    connection: XSyncConnection;
    auth: XAuth;
    wanted: XSyncFeed[];
    saveBatch: SaveXSyncBatch;
  },
): Effect.Effect<{ savedCount: number; newestId?: string }, unknown> {
  return Effect.gen(function* () {
    const postTag = wanted.includes("post")
      ? yield* getSpecialTag(deps, connection.userId, "post")
      : null;
    const retweetTag = wanted.includes("retweet")
      ? yield* getSpecialTag(deps, connection.userId, "retweet")
      : null;
    const sinceId = connection.postsSinceId ?? snowflakeForNow();
    let paginationToken: string | undefined;
    let savedCount = 0;
    let newestId: string | undefined;

    for (let page = 0; page < MAX_POST_PAGES; page += 1) {
      const result = yield* deps.services.xSync.listOwnPosts({
        auth,
        xUserId: connection.xUserId,
        maxResults: POST_PAGE_SIZE,
        sinceId,
        paginationToken,
      });
      if (result.posts.length === 0) {
        break;
      }

      const firstId = result.posts[0]?.id;
      if (!newestId && typeof firstId === "string") {
        newestId = firstId;
      }
      savedCount += yield* saveItems({
        userId: connection.userId,
        saveBatch,
        items: buildOwnPostItems({
          posts: result.posts,
          includes: result.includes,
          postTagId: postTag?.id ?? null,
          retweetTagId: retweetTag?.id ?? null,
        }),
      });
      if (!result.nextToken) {
        break;
      }
      paginationToken = result.nextToken;
    }

    return { savedCount, newestId };
  });
}

export function syncProfileFeed(
  deps: XFeedSyncDeps,
  {
    connection,
    auth,
    feed,
    saveBatch,
  }: {
    connection: XSyncConnection;
    auth: XAuth;
    feed: "following" | "follower";
    saveBatch: SaveXSyncBatch;
  },
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    const tag = yield* getSpecialTag(deps, connection.userId, feed);
    const list = (page: {
      maxResults: number;
      paginationToken?: string;
    }): Effect.Effect<XProfilePage, unknown> =>
      feed === "following"
        ? deps.services.xSync.listFollowing({
            auth,
            xUserId: connection.xUserId,
            ...page,
          })
        : deps.services.xSync.listFollowers({
            auth,
            xUserId: connection.xUserId,
            ...page,
          });
    const profiles = yield* collectNewItems<PrefetchedXProfile>({
      logger: deps.services.logger,
      findKnownIds: (ids) =>
        attempt(() =>
          deps.storage.xSync.findTaggedExternalIds({
            tagId: tag.id,
            since: connection.connectedAt,
            externalIds: ids,
          }),
        ),
      limit: getRunItemLimit(connection),
      minPageSize: 1,
      getId: (profile) => normalizeTwitterHandle(profile.username),
      list: (page) =>
        list(page).pipe(
          Effect.map(({ profiles: items, nextToken }) => ({
            items,
            nextToken,
          })),
        ),
    });

    return yield* saveItems({
      userId: connection.userId,
      saveBatch,
      items: profiles
        .toReversed()
        .map((profile) => buildProfileItem(profile, [tag.id])),
    });
  });
}

export function syncFoldersIfDue(
  deps: XFeedSyncDeps,
  params: {
    connection: XSyncConnection;
    auth: XAuth;
    bookmarksEnabled: boolean;
  },
): Effect.Effect<string | undefined, unknown> {
  return Effect.gen(function* () {
    const { connection, auth } = params;
    const lastSyncedMs = connection.lastFolderSyncAt
      ? Date.parse(connection.lastFolderSyncAt)
      : 0;
    if (
      !params.bookmarksEnabled ||
      Date.now() - lastSyncedMs < FOLDER_RESYNC_INTERVAL_MS
    ) {
      return undefined;
    }

    const folders = yield* deps.services.xSync.listBookmarkFolders({
      auth,
      xUserId: connection.xUserId,
    });
    for (const folder of folders) {
      const postIds = yield* deps.services.xSync.listBookmarkFolderPostIds({
        auth,
        xUserId: connection.xUserId,
        folderId: folder.id,
      });
      const tag = yield* attemptWrite(() =>
        deps.storage.pageInteractions.upsertExternalTagEntity(
          {
            id: generateUUID(),
            name: folder.name,
            tag_type: X_BOOKMARK_FOLDER_TAG_TYPE,
            external_id: folder.id,
          },
          connection.userId,
        ),
      );
      yield* attemptWrite(() =>
        deps.storage.xSync.tagLibraryPosts({
          userId: connection.userId,
          tagId: tag.id,
          postIds,
        }),
      );
    }

    return new Date().toISOString();
  });
}
