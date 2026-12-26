import { Effect } from "effect";
import { isRecord } from "@app/common/features/page-interactions/utils/is-record";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readByIdsEffect } from "../../core/storage/read-by-ids";

export function getThreadSummarySelectorIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    threadId: string;
  },
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const relationshipRows = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities_relationships")
        .select("target_id")
        .eq("source_id", params.threadId)
        .abortSignal(signal),
    );
    const targetIds = relationshipRows
      .map((row) => row.target_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    const selectorRows = yield* readByIdsEffect(targetIds, (batch, signal) =>
      db
        .from("content_entities")
        .select("id, metadata")
        .in("id", batch)
        .eq("type", "selector")
        .eq("user_id", params.userId)
        .abortSignal(signal),
    );
    return selectorRows
      .filter(
        (row) =>
          isRecord(row.metadata) && row.metadata.selector_type === "summary",
      )
      .map((row) => row.id);
  });
}
