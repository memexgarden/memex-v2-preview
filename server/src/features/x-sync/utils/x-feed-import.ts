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
import { attempt } from "../../core/utils/attempt";
import { onStop } from "../../core/utils/stop-within";
import {
  buildOwnPostItems,
  buildPostItem,
  buildProfileItem,
  describeError,
  toOwnKeyAuth,
} from "./x-sync-items";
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

function importPage(
  deps: XImportDeps,
  params: {
    connection: XSyncConnection;
    auth: XAuth;
    feed: XSyncImportFeed;
    paginationToken?: string;
  },
): Effect.Effect<ImportedPage, unknown> {
  const { connection, auth, feed, paginationToken } = params;
  const { xSync } = deps.services;
  const page = {
    auth,
    xUserId: connection.xUserId,
    maxResults: IMPORT_PAGE_SIZE,
    paginationToken,
  };

  return Effect.gen(function* () {
    if (feed === "following" || feed === "follower") {
      const tag = yield* getSpecialTag(deps, connection.userId, feed);
      const result = yield* feed === "following"
        ? xSync.listFollowing(page)
        : xSync.listFollowers(page);
      return {
        items: result.profiles.map((profile) =>
          buildProfileItem(profile, [tag.id]),
        ),
        nextToken: result.nextToken,
      };
    }

    if (feed === "post") {
      const postTag = yield* getSpecialTag(deps, connection.userId, "post");
      const retweetTag = yield* getSpecialTag(
        deps,
        connection.userId,
        "retweet",
      );
      const result = yield* xSync.listOwnPosts(page);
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

    const tag = yield* getSpecialTag(deps, connection.userId, feed);
    const result = yield* feed === "bookmark"
      ? xSync.listBookmarks(page)
      : xSync.listLikedPosts(page);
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
  });
}

function assertImportCredits(
  deps: XImportDeps,
  userId: string,
  itemCount: number,
): Effect.Effect<void, unknown> {
  if (deps.isSelfHosted) {
    return Effect.void;
  }

  const requiredMicros = itemCount * X_OWN_KEY_SAVE_USAGE_MICROS;
  return attempt(() => deps.getUsageBalanceMicros(userId)).pipe(
    Effect.flatMap((balanceMicros) =>
      balanceMicros < requiredMicros
        ? Effect.fail(new XSyncInsufficientCreditsError())
        : Effect.void,
    ),
  );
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
      const connection = yield* attempt(() =>
        deps.storage.xSync.getConnection(userId),
      );
      const feed = findUnfinishedImportFeed(connection?.importState ?? null);
      if (!connection?.enabled || !feed) {
        return processedCount;
      }
      const state = connection.importState[feed]!;
      processedCount += yield* importNextPage(deps, {
        connection,
        feed,
        state,
        countResume,
        saveBatch,
      }).pipe(
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.catch((error) =>
          recordImportFailure(deps, { userId, feed, state, error }),
        ),
      );
      countResume = false;
    }
  });
}

/**
 * A stop ends the read of a page. After the read, the items, the setting of
 * the feed and the place of the import are stored as one step: with only a
 * part of them, the next start would read and pay for the page again, or
 * leave the feed off.
 */
function importNextPage(
  deps: XImportDeps,
  {
    connection,
    feed,
    state,
    countResume,
    saveBatch,
  }: {
    connection: XSyncConnection;
    feed: XSyncImportFeed;
    state: XSyncImportFeedState;
    countResume: boolean;
    saveBatch: SaveXSyncBatch;
  },
): Effect.Effect<number, unknown> {
  const { userId } = connection;
  const saveState = (next: XSyncImportFeedState) =>
    saveFeedState(deps, userId, feed, next);
  const read = readPage(
    deps,
    { connection, feed, paginationToken: state.paginationToken },
    1,
  ).pipe(
    Effect.tap(({ items }) => assertImportCredits(deps, userId, items.length)),
  );
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      if (countResume) {
        // A page that takes the process down must not do so at each start.
        const resumeCount = (state.resumeCount ?? 0) + 1;
        if (resumeCount > MAX_RESUMES_PER_PAGE) {
          return yield* Effect.fail(
            new Error("The import stopped several times at the same page"),
          );
        }
        yield* saveState({ ...state, resumeCount });
      }
      const { items, nextToken } = yield* onStop(restore(read), () =>
        // An orderly stop is not the fault of the page.
        countResume ? Effect.ignore(saveState(state)) : Effect.void,
      );
      yield* saveItems({ userId, items, saveBatch });
      if (!nextToken && (feed === "following" || feed === "follower")) {
        yield* enableFeed(deps, userId, feed);
      }
      yield* saveState({
        status: nextToken ? "running" : "completed",
        paginationToken: nextToken,
        processedCount: state.processedCount + items.length,
      });
      return items.length;
    }),
  );
}

function readPage(
  deps: XImportDeps,
  params: {
    connection: XSyncConnection;
    feed: XSyncImportFeed;
    paginationToken?: string;
  },
  tries: number,
): Effect.Effect<ImportedPage, unknown> {
  return attempt(() => deps.resolveXApiAccess(params.connection.userId)).pipe(
    Effect.flatMap((access) =>
      access.source === "own_keys"
        ? importPage(deps, { ...params, auth: toOwnKeyAuth(access).user })
        : // The sync itself can go on with Memex's keys, so this is not a
          // credentials failure of the connection.
          Effect.fail(new Error("Importing requires your own X API keys")),
    ),
    Effect.catch((error) => {
      const delayMs =
        tries < MAX_PAGE_ATTEMPTS ? getRetryDelayMs(error, tries) : null;
      return delayMs === null
        ? Effect.fail(error)
        : Effect.sleep(delayMs).pipe(
            Effect.andThen(readPage(deps, params, tries + 1)),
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
  const { xSync } = deps.storage;
  return Effect.gen(function* () {
    // Read again, so that feeds queued or stopped during the page stay so.
    const latest = yield* attempt(() => xSync.getConnection(userId));
    if (latest?.enabled) {
      yield* attempt(() =>
        xSync.saveImportState({
          userId,
          importState: { ...latest.importState, [feed]: state },
        }),
      );
    }
  }).pipe(Effect.uninterruptible);
}
