import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { BackendDatabaseClient } from "../../core/database/database";

/**
 * Finds the stored row of an item that the user owns. An earlier error could
 * store one item two times: then the row in the library, else the oldest.
 */
export async function findOwnedContentRowId(
  db: BackendDatabaseClient,
  params: { type: ContentEntity["type"]; externalId: string; userId: string },
): Promise<string | null> {
  const { data: rows, error } = await db
    .from("content_entities")
    .select("id")
    .eq("type", params.type)
    .eq("external_id", params.externalId)
    .eq("user_id", params.userId)
    .order("created_at")
    .order("id");
  if (error) throw error;
  const ids = rows.map((row) => row.id);
  const [oldestId = null] = ids;
  if (ids.length < 2) return oldestId;

  const { data: entries, error: entriesError } = await db
    .from("user_content_entities")
    .select("content_id")
    .eq("user_id", params.userId)
    .in("content_id", ids);
  if (entriesError) throw entriesError;
  const savedIds = new Set(entries.map((entry) => entry.content_id));
  return ids.find((id) => savedIds.has(id)) ?? oldestId;
}
