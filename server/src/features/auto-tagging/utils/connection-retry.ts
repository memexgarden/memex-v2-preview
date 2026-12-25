import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import type {
  AutoTaggingFailedStageRow,
  AutoTaggingOutcomeRow,
} from "../storage/auto-tagging-storage";
import { BACKFILL_QUEUE_SOURCE } from "./auto-tagging-storage-helpers";
import { enqueueAutoTaggingBackfillForContentEntities } from "./backfill";
import { retryUnstartedBackfillItems } from "./unstarted-retry";

/**
 * Provider runtime messages for a task that found no usable connected
 * account. Rows that failed before `recordAiConnectionUnavailable` stored its
 * marker carry only these.
 */
const CONNECTION_UNAVAILABLE_ERROR_TEXTS = [
  "Connect an account for the selected AI model before using this feature",
  "Connect an AI provider subscription before using auto-tagging.",
  "The selected AI model is not available through a connected account",
];

export type ConnectionRetryUserResult = {
  userId: string;
  connectedAt: string | null;
  retryContentEntityIds: string[];
  ruleCount: number;
  eligibleCount: number;
  queuedCount: number;
  updatedCount: number;
  skippedAlreadyTaggedCount: number;
};

function isConnectionUnavailableFailure(
  row: Pick<AutoTaggingFailedStageRow, "error" | "connectionUnavailable">,
): boolean {
  if (row.connectionUnavailable) {
    return true;
  }
  const error = row.error;
  return (
    error != null &&
    CONNECTION_UNAVAILABLE_ERROR_TEXTS.some((text) => error.includes(text))
  );
}

function isActiveBackfillRow(row: AutoTaggingOutcomeRow): boolean {
  return (
    row.source === BACKFILL_QUEUE_SOURCE &&
    (row.overallStatus === "queued" || row.overallStatus === "running")
  );
}

function isTerminalAutoTaggingRow(row: AutoTaggingOutcomeRow): boolean {
  return (
    row.autoTaggingStatus === "completed" ||
    row.autoTaggingStatus === "failed" ||
    row.autoTaggingStatus === "skipped"
  );
}

/**
 * An item needs a retry when its latest auto-tagging outcome is a failure
 * for want of a connected account, that failure happened before the user's
 * latest (re)connect, and no backfill row for it is waiting or running.
 */
function selectRetryContentEntityIds(params: {
  outcomes: AutoTaggingOutcomeRow[];
  connectedAt: string;
}): string[] {
  const outcomesByContentEntityId = new Map<string, AutoTaggingOutcomeRow[]>();
  for (const outcome of params.outcomes) {
    const rows = outcomesByContentEntityId.get(outcome.contentEntityId);
    if (rows) {
      rows.push(outcome);
    } else {
      outcomesByContentEntityId.set(outcome.contentEntityId, [outcome]);
    }
  }

  const connectedAtMs = Date.parse(params.connectedAt);
  const contentEntityIds: string[] = [];
  for (const [contentEntityId, rows] of outcomesByContentEntityId) {
    if (rows.some(isActiveBackfillRow)) {
      continue;
    }
    const latest = rows
      .filter(isTerminalAutoTaggingRow)
      .sort(
        (left, right) =>
          Date.parse(right.finishedAt) - Date.parse(left.finishedAt),
      )[0];
    if (
      latest?.autoTaggingStatus === "failed" &&
      isConnectionUnavailableFailure(latest) &&
      Date.parse(latest.finishedAt) < connectedAtMs
    ) {
      contentEntityIds.push(contentEntityId);
    }
  }
  return contentEntityIds;
}

/**
 * Re-runs auto-tagging, through the backfill queue, for the user's items
 * whose auto-tagging failed because no connected account could run it, and
 * for backfill items whose workers did not start.
 * Does nothing while the user has no connected account.
 */
export function retryConnectionFailedAutoTagging(
  { userId }: { userId: string },
  deps: FunctionHandlerDeps,
): Effect.Effect<ConnectionRetryUserResult, unknown> {
  const storage = deps.storage.autoTagging;
  return Effect.gen(function* () {
    const result: ConnectionRetryUserResult = {
      userId,
      connectedAt: null,
      retryContentEntityIds: [],
      ruleCount: 0,
      eligibleCount: 0,
      queuedCount: 0,
      updatedCount: 0,
      skippedAlreadyTaggedCount: 0,
    };

    const connections = yield* storage.listConnectedAiRuntimeConnections({
      userId,
    });
    const connectedAt = connections
      .map((connection) => connection.connectedAt)
      .sort((left, right) => Date.parse(right) - Date.parse(left))[0];
    if (!connectedAt) {
      return result;
    }
    result.connectedAt = connectedAt;

    const failedRows = yield* storage.listFailedAutoTaggingRows({ userId });
    const failedContentEntityIds = [
      ...new Set(
        failedRows
          .filter(isConnectionUnavailableFailure)
          .map((row) => row.contentEntityId),
      ),
    ];
    result.retryContentEntityIds = selectRetryContentEntityIds({
      outcomes: yield* readEffect(() =>
        storage.listAutoTaggingOutcomeRows({
          userId,
          contentEntityIds: failedContentEntityIds,
        }),
      ),
      connectedAt,
    });
    const queued = yield* enqueueAutoTaggingBackfillForContentEntities({
      deps,
      userId,
      contentEntityIds: result.retryContentEntityIds,
    });
    // The call above queued its pages for every rule. A start that failed
    // there waits for the next retry.
    const queuedPageIds = new Set(result.retryContentEntityIds);
    const unstartedItems = yield* storage.listUnstartedBackfillItems({
      userId,
    });
    const retried = yield* retryUnstartedBackfillItems({
      deps,
      userId,
      items: unstartedItems.filter(
        (item) => !queuedPageIds.has(item.contentEntityId),
      ),
    });
    return {
      ...result,
      ...queued,
      queuedCount: queued.queuedCount + retried.queuedCount,
    };
  });
}
