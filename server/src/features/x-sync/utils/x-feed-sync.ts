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

export async function syncPostFeed(
  deps: XFeedSyncDeps,
  params: {
    connection: XSyncConnection;
    feed: "bookmark" | "like";
    saveBatch: SaveXSyncBatch;
    minPageSize: number;
    list(page: {
      maxResults: number;
      paginationToken?: string;
    }): Promise<XPostPage>;
  },
): Promise<number> {
  const { connection, feed } = params;
  const tag = await getSpecialTag(deps, connection.userId, feed);
  const baseline = connection.baselineIds[feed] ?? [];
  const includesByPostId = new Map<string, PrefetchedXPost["includes"]>();
  const posts = await collectNewItems<XRawRecord>({
    logger: deps.services.logger,
    findKnownIds: async (ids) => [
      ...baseline.filter((id) => ids.includes(id)),
      ...(await deps.storage.xSync.findTaggedExternalIds({
        tagId: tag.id,
        since: connection.connectedAt,
        externalIds: ids,
      })),
    ],
    limit: getRunItemLimit(connection),
    minPageSize: params.minPageSize,
    getId: (post) => (typeof post.id === "string" ? post.id : null),
    list: async (page) => {
      const result = await params.list(page);
      for (const post of result.posts) {
        if (typeof post.id === "string") {
          includesByPostId.set(post.id, result.includes);
        }
      }
      return { items: result.posts, nextToken: result.nextToken };
    },
  });

  const items = posts.toReversed().flatMap((post) => {
    const item = buildPostItem({
      post,
      includes: includesByPostId.get(post.id as string),
      tagIds: [tag.id],
    });
    return item ? [item] : [];
  });
  return saveItems({
    userId: connection.userId,
    items,
    saveBatch: params.saveBatch,
  });
}

export async function syncOwnPosts(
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
): Promise<{ savedCount: number; newestId?: string }> {
  const postTag = wanted.includes("post")
    ? await getSpecialTag(deps, connection.userId, "post")
    : null;
  const retweetTag = wanted.includes("retweet")
    ? await getSpecialTag(deps, connection.userId, "retweet")
    : null;
  const sinceId = connection.postsSinceId ?? snowflakeForNow();
  let paginationToken: string | undefined;
  let savedCount = 0;
  let newestId: string | undefined;

  for (let page = 0; page < MAX_POST_PAGES; page += 1) {
    const result = await deps.services.xSync.listOwnPosts({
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
    savedCount += await saveItems({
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
}

export async function syncProfileFeed(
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
): Promise<number> {
  const tag = await getSpecialTag(deps, connection.userId, feed);
  const list = (page: {
    maxResults: number;
    paginationToken?: string;
  }): Promise<XProfilePage> =>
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
  const profiles = await collectNewItems<PrefetchedXProfile>({
    logger: deps.services.logger,
    findKnownIds: (ids) =>
      deps.storage.xSync.findTaggedExternalIds({
        tagId: tag.id,
        since: connection.connectedAt,
        externalIds: ids,
      }),
    limit: getRunItemLimit(connection),
    minPageSize: 1,
    getId: (profile) => normalizeTwitterHandle(profile.username),
    list: async (page) => {
      const result = await list(page);
      return { items: result.profiles, nextToken: result.nextToken };
    },
  });

  return saveItems({
    userId: connection.userId,
    saveBatch,
    items: profiles
      .toReversed()
      .map((profile) => buildProfileItem(profile, [tag.id])),
  });
}

export async function syncFoldersIfDue(
  deps: XFeedSyncDeps,
  params: {
    connection: XSyncConnection;
    auth: XAuth;
    newBookmarks: boolean;
    bookmarksEnabled: boolean;
  },
): Promise<string | undefined> {
  const { connection, auth } = params;
  const lastSyncedMs = connection.lastFolderSyncAt
    ? Date.parse(connection.lastFolderSyncAt)
    : 0;
  const weeklyPassDue =
    params.bookmarksEnabled &&
    Date.now() - lastSyncedMs >= FOLDER_RESYNC_INTERVAL_MS;
  if (!params.newBookmarks && !weeklyPassDue) {
    return undefined;
  }

  const folders = await deps.services.xSync.listBookmarkFolders({
    auth,
    xUserId: connection.xUserId,
  });
  for (const folder of folders) {
    const postIds = await deps.services.xSync.listBookmarkFolderPostIds({
      auth,
      xUserId: connection.xUserId,
      folderId: folder.id,
    });
    const tag = await deps.storage.pageInteractions.upsertExternalTagEntity(
      {
        id: generateUUID(),
        name: folder.name,
        tag_type: X_BOOKMARK_FOLDER_TAG_TYPE,
        external_id: folder.id,
      },
      connection.userId,
    );
    await deps.storage.xSync.tagLibraryPosts({
      userId: connection.userId,
      tagId: tag.id,
      postIds,
    });
  }

  return new Date().toISOString();
}
