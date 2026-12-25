import { Effect } from "effect";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import type { MigrationWorkerContext } from "./migration-worker-context";

export function loadUserOwnedContentIds(
  context: Pick<MigrationWorkerContext, "db">,
  params: {
    userId: string;
    contentIds: string[];
  },
): Effect.Effect<Set<string>, unknown> {
  return readByIdsEffect(params.contentIds, (batch, signal) =>
    context.db
      .from("user_content_entities")
      .select("content_id")
      .eq("user_id", params.userId)
      .in("content_id", batch)
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => new Set(rows.map((row) => row.content_id))));
}
