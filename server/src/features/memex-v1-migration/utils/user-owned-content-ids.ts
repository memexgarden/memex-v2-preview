import { chunks } from "./memex-v1-migration-worker-helpers";
import type { MigrationWorkerContext } from "./migration-worker-context";

export async function loadUserOwnedContentIds(
  context: Pick<MigrationWorkerContext, "db">,
  params: {
    userId: string;
    contentIds: string[];
  },
): Promise<Set<string>> {
  const existingIds = new Set<string>();
  for (const batch of chunks(params.contentIds, 250)) {
    if (batch.length === 0) continue;
    const { data, error } = await context.db
      .from("user_content_entities")
      .select("content_id")
      .eq("user_id", params.userId)
      .in("content_id", batch);
    if (error) throw error;
    for (const row of data ?? []) existingIds.add(row.content_id);
  }
  return existingIds;
}
