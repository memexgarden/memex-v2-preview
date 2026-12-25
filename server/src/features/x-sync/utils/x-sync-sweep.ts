import { Effect } from "effect";
import type {
  SweepXSyncInput,
  SweepXSyncOutput,
} from "@app/common/features/x-sync/types";
import type { XSyncConnection, XSyncStorageInterface } from "../storage/types";
import type { SaveXSyncBatch, XSyncFeed } from "../types";
import { onStop } from "../../core/utils/stop-within";
import { getEnabledFeeds } from "./x-feed-settings";
import { reconcileLikeSubscription } from "./x-key-source";
import { deleteLikeSubscription } from "./x-like-listener";
import { recordSyncFailure } from "./x-sync-failure";
import {
  claimAndSync,
  runClaimedSync,
  undoAtStop,
  withClaims,
  type XSyncRunDeps,
} from "./x-sync-run";

const INACTIVITY_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_SWEEP_BATCH_SIZE = 10;
const MAX_SWEEP_BATCH_SIZE = 50;

type XSyncSweepDeps = XSyncRunDeps & {
  storage: {
    xSync: Pick<
      XSyncStorageInterface,
      | "claimDueConnections"
      | "listConnectionsToPause"
      | "listPausedConnections"
      | "setPausedAt"
    >;
  };
};

interface SweptConnection {
  connection: XSyncConnection;
  output: SweepXSyncOutput;
  saveBatch: SaveXSyncBatch;
}

export function sweepConnections(
  deps: XSyncSweepDeps,
  input: SweepXSyncInput,
  saveBatch: SaveXSyncBatch,
): Effect.Effect<SweepXSyncOutput, unknown> {
  const batchSize = Math.min(
    Math.max(Math.trunc(input.batchSize ?? DEFAULT_SWEEP_BATCH_SIZE), 1),
    MAX_SWEEP_BATCH_SIZE,
  );
  const output: SweepXSyncOutput = {
    processedUserCount: 0,
    failedUserCount: 0,
    pausedUserCount: 0,
    savedItemCount: 0,
  };
  // One user's failure must not keep the others from their sync.
  const countFailure = (step: "pause" | "resume" | "sync", userId: string) =>
    Effect.catch((error: unknown) =>
      Effect.sync(() => {
        output.failedUserCount += 1;
        deps.services.logger.warn("[x-sync] Sweep step failed", {
          userId,
          step,
          error,
        });
      }),
    );
  const { xSync } = deps.storage;

  return Effect.gen(function* () {
    const inactive = yield* xSync.listConnectionsToPause({
      limit: batchSize,
      cutoff: new Date(Date.now() - INACTIVITY_PERIOD_MS).toISOString(),
    });
    for (const connection of inactive) {
      yield* pause(deps, connection).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            output.pausedUserCount += 1;
          }),
        ),
        countFailure("pause", connection.userId),
      );
    }

    const active = yield* xSync.listPausedConnections({
      limit: batchSize,
      shouldResume: ({ pausedAt, lastMemexActiveAt }) =>
        !!pausedAt && lastMemexActiveAt > pausedAt,
    });
    for (const connection of active) {
      yield* resume(deps, { connection, output, saveBatch }).pipe(
        countFailure("resume", connection.userId),
      );
    }

    yield* withClaims(deps, xSync.claimDueConnections(batchSize), (claimed) =>
      Effect.forEach(
        claimed,
        (connection) =>
          syncAllFeeds(deps, { connection, output, saveBatch }).pipe(
            countFailure("sync", connection.userId),
          ),
        { discard: true },
      ),
    );
    return output;
  });
}

function syncAllFeeds(
  deps: XSyncSweepDeps,
  { connection, output, saveBatch }: SweptConnection,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const feeds = yield* allFeedsForConnection(deps, connection);
    output.savedItemCount += yield* runClaimedSync(deps, {
      connection,
      feeds,
      saveBatch,
    });
    output.processedUserCount += 1;
  });
}

function pause(
  deps: XSyncSweepDeps,
  connection: XSyncConnection,
): Effect.Effect<void, unknown> {
  const { userId } = connection;
  return deleteLikeSubscription(deps, connection).pipe(
    Effect.andThen(
      deps.storage.xSync.setPausedAt({
        userId,
        pausedAt: new Date().toISOString(),
      }),
    ),
    Effect.tapError((error) => recordSyncFailure(deps, userId, error)),
  );
}

function resume(
  deps: XSyncSweepDeps,
  { connection: { userId, pausedAt }, output, saveBatch }: SweptConnection,
): Effect.Effect<void, unknown> {
  const { xSync } = deps.storage;
  // X bills the likes listener, which the last step makes, so a connection
  // that has one stays active.
  const pauseAgain = xSync
    .getConnection(userId)
    .pipe(
      Effect.flatMap((connection) =>
        connection?.likeSubscriptionId
          ? Effect.void
          : xSync.setPausedAt({ userId, pausedAt }),
      ),
    );
  const sync = claimAndSync(deps, userId, (claimed) =>
    Effect.gen(function* () {
      // Likes missed during the pause are read once, then the webhook
      // takes over again.
      const all = yield* allFeedsForConnection(deps, claimed);
      const feeds = (yield* getEnabledFeeds(deps, userId)).includes("like")
        ? [...new Set<XSyncFeed>([...all, "like"])]
        : all;
      output.savedItemCount += yield* runClaimedSync(deps, {
        connection: claimed,
        feeds,
        saveBatch,
      });
      yield* reconcileLikeSubscription(deps, userId).pipe(
        Effect.tapError((error) => recordSyncFailure(deps, userId, error)),
      );
      output.processedUserCount += 1;
    }),
  );
  return Effect.uninterruptibleMask((restore) =>
    xSync
      .setPausedAt({
        userId,
        pausedAt: null,
        // A resume syncs at once. Without the check of today, the same sweep
        // would claim the connection as due and pay X again.
        lastDailyCheckOn: new Date().toISOString().slice(0, 10),
      })
      .pipe(
        // Only a paused connection gets this step, so a stop before its likes
        // listener exists pauses it again.
        Effect.andThen(
          onStop(restore(sync), () => undoAtStop(deps, userId, pauseAgain)),
        ),
        Effect.asVoid,
      ),
  );
}

function allFeedsForConnection(
  deps: XSyncSweepDeps,
  connection: XSyncConnection,
): Effect.Effect<XSyncFeed[], unknown> {
  return getEnabledFeeds(deps, connection.userId).pipe(
    Effect.map((enabled) =>
      enabled.filter((feed) => {
        if (feed === "like") {
          // Likes arrive by webhook; a read only runs to catch up after
          // a pause.
          return false;
        }
        if (feed === "following" || feed === "follower") {
          return (
            connection.authMode === "own_keys" &&
            connection.importState[feed]?.status === "completed"
          );
        }
        return true;
      }),
    ),
  );
}
