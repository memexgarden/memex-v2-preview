import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import {
  BACKFILL_IN_FILTER_CHUNK_SIZE,
  BACKFILL_PAGE_SIZE,
  BACKFILL_QUEUE_SOURCE,
  chunkArray,
  normalizeStringIds,
} from "../utils/auto-tagging-storage-helpers";
import type { AutoTaggingRunRow, AutoTaggingUnstartedItem } from "./types";

/** Failed backfill items that show no attempt, with their own rule and page. */
export function listUnstartedBackfillItems(
  db: BackendDatabaseClient,
  params: { userId: string },
): Effect.Effect<AutoTaggingUnstartedItem[], unknown> {
  return readAllPages((lastId, signal) => {
    const query = db
      .from("content_processing_requests")
      .select("id, content_entity_id, rule_id:original_payload->>rule_id")
      .eq("source", BACKFILL_QUEUE_SOURCE)
      .eq("user_id", params.userId)
      .eq("overall_status", "failed")
      .eq("auto_tagging_attempts", 0)
      .is("auto_tagging_started_at", null);
    return (lastId ? query.gt("id", lastId) : query)
      .order("id", { ascending: true })
      .limit(BACKFILL_PAGE_SIZE)
      .abortSignal(signal);
  }).pipe(
    Effect.map((rows) =>
      rows.flatMap((row) =>
        row.content_entity_id && row.rule_id
          ? [
              {
                id: row.id,
                contentEntityId: row.content_entity_id,
                ruleId: row.rule_id,
              },
            ]
          : [],
      ),
    ),
  );
}

/** Every save and backfill row of the pages. */
export function listAutoTaggingRuns(
  db: BackendDatabaseClient,
  params: { userId: string; contentEntityIds: string[] },
): Effect.Effect<AutoTaggingRunRow[], unknown> {
  const chunks = chunkArray(
    normalizeStringIds(params.contentEntityIds),
    BACKFILL_IN_FILTER_CHUNK_SIZE,
  );
  return Effect.forEach(chunks, (chunk) =>
    readAllPages((lastId, signal) => {
      const query = db
        .from("content_processing_requests")
        .select(
          "id, content_entity_id, source, overall_status, auto_tagging_status, auto_tagging_attempts, auto_tagging_started_at, auto_tagging_finished_at, created_at, updated_at, rule_id:original_payload->>rule_id",
        )
        .eq("user_id", params.userId)
        .in("content_entity_id", chunk);
      return (lastId ? query.gt("id", lastId) : query)
        .order("id", { ascending: true })
        .limit(BACKFILL_PAGE_SIZE)
        .abortSignal(signal);
    }),
  ).pipe(
    Effect.map((pages) =>
      pages.flat().flatMap((row) =>
        row.content_entity_id
          ? [
              {
                id: row.id,
                contentEntityId: row.content_entity_id,
                ruleId: row.rule_id,
                source: row.source,
                overallStatus: row.overall_status,
                autoTaggingStatus: row.auto_tagging_status,
                attempts: row.auto_tagging_attempts,
                startedAt: row.auto_tagging_started_at,
                finishedAt: row.auto_tagging_finished_at,
                createdAt: row.created_at,
                updatedAt: row.updated_at,
              },
            ]
          : [],
      ),
    ),
  );
}

function readAllPages<Row extends { id: string }>(
  readPage: (
    lastId: string | undefined,
    signal: AbortSignal,
  ) => PromiseLike<
    { data: Row[]; error: null } | { data: null; error: object }
  >,
): Effect.Effect<Row[], unknown> {
  return Effect.gen(function* () {
    const rows: Row[] = [];
    while (true) {
      // Rows can change between pages, so an offset would skip some.
      const page = yield* readPostgrestEffect((signal) =>
        readPage(rows.at(-1)?.id, signal),
      );
      rows.push(...page);
      if (page.length < BACKFILL_PAGE_SIZE) return rows;
    }
  });
}
