import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  BACKFILL_PAGE_SIZE,
  BACKFILL_QUEUE_SOURCE,
} from "../utils/auto-tagging-storage-helpers";

type UnfinishedBackfillRow = {
  id: string;
  created_at: string;
  batch_id: string | null;
};

/** The backfills with an unfinished item that changed since the given time. */
export function listUnfinishedBackfills(
  db: BackendDatabaseClient,
  params: { updatedSince: string },
): Effect.Effect<string[], unknown> {
  return Effect.map(listUnfinishedRows(db, params), (rows) => [
    ...new Set(rows.flatMap((row) => row.batch_id ?? [])),
  ]);
}

/** The unfinished items of one backfill, oldest first. */
export function listUnfinishedBackfillRequestIds(
  db: BackendDatabaseClient,
  params: { batchId: string },
): Effect.Effect<string[], unknown> {
  return Effect.map(listUnfinishedRows(db, params), (rows) =>
    rows
      .toSorted((left, right) =>
        left.created_at.localeCompare(right.created_at),
      )
      .map((row) => row.id),
  );
}

/** An item that a worker already took reports its own outcome. */
export function failQueuedBackfillRows(
  db: BackendDatabaseClient,
  params: { batchId: string; message: string },
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => {
      const { error } = await db
        .from("content_processing_requests")
        .update({
          overall_status: "failed",
          auto_tagging_status: "failed",
          auto_tagging_error: params.message,
          auto_tagging_finished_at: new Date().toISOString(),
          last_error_stage: "auto_tagging",
          last_error_message: params.message,
        })
        .eq("source", BACKFILL_QUEUE_SOURCE)
        .eq("overall_status", "queued")
        .filter("original_payload->>batch_id", "eq", params.batchId);
      if (error) throw error;
    },
    catch: (error) => error,
  });
}

function listUnfinishedRows(
  db: BackendDatabaseClient,
  filter: { batchId?: string; updatedSince?: string },
): Effect.Effect<UnfinishedBackfillRow[], unknown> {
  return Effect.gen(function* () {
    const rows: UnfinishedBackfillRow[] = [];
    while (true) {
      // Items finish while the pages load, so an offset would skip rows.
      const page = yield* readUnfinishedPage(db, filter, rows.at(-1)?.id);
      rows.push(...page);
      if (page.length < BACKFILL_PAGE_SIZE) return rows;
    }
  });
}

function readUnfinishedPage(
  db: BackendDatabaseClient,
  filter: { batchId?: string; updatedSince?: string },
  lastId: string | undefined,
): Effect.Effect<UnfinishedBackfillRow[], unknown> {
  return Effect.tryPromise({
    try: async (signal) => {
      let query = db
        .from("content_processing_requests")
        .select("id, created_at, batch_id:original_payload->>batch_id")
        .eq("source", BACKFILL_QUEUE_SOURCE)
        .in("overall_status", ["queued", "running"]);
      if (filter.batchId) {
        query = query.filter(
          "original_payload->>batch_id",
          "eq",
          filter.batchId,
        );
      }
      if (filter.updatedSince) {
        query = query.gte("updated_at", filter.updatedSince);
      }
      if (lastId) query = query.gt("id", lastId);
      const { data, error } = await query
        .order("id", { ascending: true })
        .limit(BACKFILL_PAGE_SIZE)
        .abortSignal(signal);
      if (error) throw error;
      return data;
    },
    catch: (error) => error,
  });
}
