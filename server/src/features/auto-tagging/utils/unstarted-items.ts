import type { AutoTaggingRunRow } from "../storage/types";
import {
  BACKFILL_QUEUE_SOURCE,
  BACKFILL_RECOVERY_WINDOW_MS,
} from "./auto-tagging-storage-helpers";

/**
 * A new start that takes over an item resets its attempts, also when a worker
 * ran it before. It takes over a run only after the recovery window of 24
 * hours, so an item that failed this early was never attempted. The workers
 * refuse a start within about two minutes.
 */
const UNSTARTED_FAILURE_LIMIT_MS = 60 * 60 * 1000;

function isUnstarted(row: AutoTaggingRunRow): boolean {
  return (
    row.source === BACKFILL_QUEUE_SOURCE &&
    row.overallStatus === "failed" &&
    row.attempts === 0 &&
    row.startedAt === null &&
    row.finishedAt !== null &&
    Date.parse(row.finishedAt) - Date.parse(row.createdAt) <
      UNSTARTED_FAILURE_LIMIT_MS
  );
}

function isOpen(row: AutoTaggingRunRow): boolean {
  return (
    ["queued", "running"].includes(row.overallStatus) &&
    ["pending", "running"].includes(row.autoTaggingStatus)
  );
}

/** Whether another row already did, or will do, the work of the item. */
function replacesItem(
  row: AutoTaggingRunRow,
  item: AutoTaggingRunRow,
  now: number,
): boolean {
  const itemCreatedAt = Date.parse(item.createdAt);
  if (row.source === BACKFILL_QUEUE_SOURCE) {
    return (
      row.ruleId === item.ruleId &&
      (isOpen(row) || Date.parse(row.updatedAt) >= itemCreatedAt)
    );
  }
  // A save does not name its rules, so it counts for every rule.
  if (
    isOpen(row) &&
    Date.parse(row.updatedAt) > now - BACKFILL_RECOVERY_WINDOW_MS
  ) {
    return true;
  }
  return (
    row.startedAt !== null &&
    Date.parse(row.finishedAt ?? row.updatedAt) >= itemCreatedAt
  );
}

/**
 * The pages of the given items that no newer row replaced. A newer item that
 * failed the same way also replaces one, because another retry queued it.
 */
export function selectUnstartedPageIds(params: {
  runs: AutoTaggingRunRow[];
  itemIds: ReadonlySet<string>;
  ruleId: string;
  now: number;
}): Set<string> {
  const { runs, itemIds, ruleId, now } = params;
  const runsByPage = Map.groupBy(runs, (run) => run.contentEntityId);
  return new Set(
    [...runsByPage].flatMap(([pageId, pageRuns]) => {
      const isRetried = pageRuns.some(
        (item) =>
          itemIds.has(item.id) &&
          item.ruleId === ruleId &&
          isUnstarted(item) &&
          !pageRuns.some(
            (run) => run.id !== item.id && replacesItem(run, item, now),
          ),
      );
      return isRetried ? [pageId] : [];
    }),
  );
}
