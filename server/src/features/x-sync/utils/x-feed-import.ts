import { Effect } from "effect";
import { X_OWN_KEY_SAVE_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import {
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
import { fromPromise } from "./from-promise";
import { failImport, findUnfinishedImportFeed } from "./x-import-state";
import { XSyncApiError } from "./x-sync-api-error";
import { isCredentialsFailure } from "./x-sync-credentials-error";
import { recordSyncFailure, type XSyncFailureDeps } from "./x-sync-failure";
import { XSyncInsufficientCreditsError } from "./x-sync-insufficient-credits-error";
import {
  getSpecialTag,
  saveItems,
  type SpecialTagDeps,
} from "./x-sync-items-save";
import { enableFeed, type XFeedSettingsDeps } from "./x-feed-settings";

const IMPORT_PAGE_SIZE = 100;
const MAX_PAGE_ATTEMPTS = 3;
// X resets its read limits every 15 minutes, so a large import goes on by
// itself. After a longer wait the user continues it.
const MAX_LIMIT_WAIT_MS = 16 * 60_000;
const MAX_RESUMES_PER_PAGE = 3;

interface ImportedPage {
  items: SaveContentItemInput[];
  nextToken?: string;
}

type XImportDeps = SpecialTagDeps &
  XSyncFailureDeps &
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
): Promise<ImportedPage> {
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

/**
 * Imports the unfinished feeds of one user, page by page. Each step reads the
 * connection again, because the user can add feeds or disconnect meanwhile.
 */
export function runImport(
  deps: XImportDeps,
  { userId, resumed }: { userId: string; resumed: boolean },
  saveBatch: SaveXSyncBatch,
): Effect.Effect<number, unknown> {
  return Effect.gen(function* () {
    let processedCount = 0;
    let countResume = resumed;
    while (true) {
      const connection = yield* fromPromise(() =>
        deps.storage.xSync.getConnection(userId),
      );
      const feed = findUnfinishedImportFeed(connection?.importState ?? null);
      if (!connection?.enabled || !feed) {
        return processedCount;
      }
      const state = connection.importState[feed]!;
      const step = countResume
        ? saveResume(deps, { userId, feed, state })
        : importNextPage(deps, { connection, feed, state, saveBatch });
      countResume = false;
      processedCount += yield* step.pipe(
        Effect.catch((error) =>
          recordImportFailure(deps, { userId, feed, state, error }),
        ),
      );
    }
  });
}

/** A page that stops the process each time must not stop it at each start. */
function saveResume(
  deps: XImportDeps,
  params: {
    userId: string;
    feed: XSyncImportFeed;
    state: XSyncImportFeedState;
  },
): Effect.Effect<number, unknown> {
  const resumeCount = (params.state.resumeCount ?? 0) + 1;
  return resumeCount > MAX_RESUMES_PER_PAGE
    ? Effect.fail(
        new Error("The import stopped several times at the same page"),
      )
    : saveFeedState(deps, params.userId, params.feed, {
        ...params.state,
        resumeCount,
      }).pipe(Effect.as(0));
}

function importNextPage(
  deps: XImportDeps,
  {
    connection,
    feed,
    state,
    saveBatch,
  }: {
    connection: XSyncConnection;
    feed: XSyncImportFeed;
    state: XSyncImportFeedState;
    saveBatch: SaveXSyncBatch;
  },
): Effect.Effect<number, unknown> {
  const { userId } = connection;
  return Effect.gen(function* () {
    const { items, nextToken } = yield* readPage(
      deps,
      { connection, feed, paginationToken: state.paginationToken },
      1,
    );
    yield* fromPromise(() => assertImportCredits(deps, userId, items.length));
    yield* fromPromise(() => saveItems({ userId, items, saveBatch }));
    if (!nextToken && (feed === "following" || feed === "follower")) {
      yield* fromPromise(() => enableFeed(deps, userId, feed));
    }
    yield* saveFeedState(deps, userId, feed, {
      status: nextToken ? "running" : "completed",
      paginationToken: nextToken,
      processedCount: state.processedCount + items.length,
    });
    return items.length;
  });
}

function readPage(
  deps: XImportDeps,
  params: {
    connection: XSyncConnection;
    feed: XSyncImportFeed;
    paginationToken?: string;
  },
  attempt: number,
): Effect.Effect<ImportedPage, unknown> {
  return fromPromise(async () => {
    const access = await deps.resolveXApiAccess(params.connection.userId);
    if (access.source !== "own_keys") {
      // The sync itself can go on with Memex's keys, so this is not a
      // credentials failure of the connection.
      throw new Error("Importing requires your own X API keys");
    }
    return importPage(deps, { ...params, auth: toOwnKeyAuth(access).user });
  }).pipe(
    Effect.catch((error) => {
      const delayMs =
        attempt < MAX_PAGE_ATTEMPTS ? getRetryDelayMs(error, attempt) : null;
      return delayMs === null
        ? Effect.fail(error)
        : Effect.sleep(delayMs).pipe(
            Effect.andThen(readPage(deps, params, attempt + 1)),
          );
    }),
  );
}

function getRetryDelayMs(error: unknown, attempt: number): number | null {
  const backoffMs = 1000 * 2 ** (attempt - 1);
  if (!(error instanceof XSyncApiError)) {
    // fetch rejects with a TypeError when it cannot reach X.
    return error instanceof TypeError ? backoffMs : null;
  }
  if (error.retryAt === undefined) {
    return error.status >= 500 ? backoffMs : null;
  }
  const waitMs = Math.max(error.retryAt - Date.now(), 0) + 1000;
  return waitMs <= MAX_LIMIT_WAIT_MS ? waitMs : null;
}

function recordImportFailure(
  deps: XImportDeps,
  {
    userId,
    feed,
    state,
    error,
  }: {
    userId: string;
    feed: XSyncImportFeed;
    state: XSyncImportFeedState;
    error: unknown;
  },
): Effect.Effect<number, unknown> {
  if (isCredentialsFailure(error)) {
    return recordSyncFailure(deps, userId, error).pipe(Effect.as(0));
  }
  const { status, retryAt } =
    error instanceof XSyncApiError ? error : { status: 0, retryAt: undefined };
  const failed = failImport(
    state,
    retryAt === undefined
      ? describeError(error)
      : `X allows no more reads until ${new Date(retryAt).toISOString().slice(0, 16).replace("T", " ")} UTC. Continue the import after that`,
  );
  return saveFeedState(
    deps,
    userId,
    feed,
    // X answers 400 for a page token that it no longer accepts, so the import
    // can only start again.
    status === 400 ? { ...failed, paginationToken: undefined } : failed,
  ).pipe(Effect.as(0));
}

function saveFeedState(
  deps: XImportDeps,
  userId: string,
  feed: XSyncImportFeed,
  state: XSyncImportFeedState,
): Effect.Effect<void, unknown> {
  return fromPromise(async () => {
    // Read again, so that feeds queued or stopped during the page stay so.
    const latest = await deps.storage.xSync.getConnection(userId);
    if (latest?.enabled) {
      await deps.storage.xSync.saveImportState({
        userId,
        importState: { ...latest.importState, [feed]: state },
      });
    }
  });
}
