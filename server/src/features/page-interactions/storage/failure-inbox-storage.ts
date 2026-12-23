import type { BackendDatabaseClient } from "../../core/database/database";
import type { ContentEntityRow } from "../types";
import type { FailedUrlInboxInsert } from "./types";

export async function getFailureInboxContentEntity(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<Pick<
  ContentEntityRow,
  "id" | "type" | "external_id" | "metadata" | "lifecycle_status"
> | null> {
  const { data, error } = await db
    .from("content_entities")
    .select("id, type, external_id, metadata, lifecycle_status")
    .eq("id", contentEntityId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function upsertFailureInboxEntry(
  db: BackendDatabaseClient,
  entry: FailedUrlInboxInsert,
): Promise<void> {
  if (entry.user_id) {
    const { error } = await db
      .from("user_failed_url_inbox")
      .upsert(entry, { onConflict: "user_id,normalized_url" });
    if (error) throw error;
    return;
  }

  const { data: existing, error: lookupError } = await db
    .from("user_failed_url_inbox")
    .select("id")
    .is("user_id", null)
    .eq("normalized_url", entry.normalized_url)
    .limit(1)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existing?.id) {
    const { user_id: _userId, ...updates } = entry;
    const { error } = await db
      .from("user_failed_url_inbox")
      .update(updates)
      .eq("id", existing.id);
    if (error) throw error;
    return;
  }

  const { error } = await db.from("user_failed_url_inbox").insert(entry);
  if (error) throw error;
}

export async function deleteFailureInboxEntry(
  db: BackendDatabaseClient,
  params: {
    normalizedUrl: string;
    userId?: string | null;
  },
): Promise<void> {
  let query = db
    .from("user_failed_url_inbox")
    .delete()
    .eq("normalized_url", params.normalizedUrl);

  if (params.userId) {
    query = query.or(`user_id.eq.${params.userId},user_id.is.null`);
  } else {
    query = query.is("user_id", null);
  }

  await query;
}
