import { Effect } from "effect";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { chunks } from "./memex-v1-migration-worker-helpers";
import type { MigrationWorkerContext } from "./migration-worker-context";

export function loadUserOwnedContentIds(
  context: Pick<MigrationWorkerContext, "db">,
  params: {
    userId: string;
    contentIds: string[];
  },
): Effect.Effect<Set<string>, unknown> {
  return Effect.gen(function* () {
    const existingIds = new Set<string>();
    for (const batch of chunks(params.contentIds, 250)) {
      const rows = yield* readPostgrestEffect((signal) =>
        context.db
          .from("user_content_entities")
          .select("content_id")
          .eq("user_id", params.userId)
          .in("content_id", batch)
          .abortSignal(signal),
      );
      for (const row of rows) existingIds.add(row.content_id);
    }
    return existingIds;
  });
}
