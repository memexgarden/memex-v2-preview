import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";
import type { FailedUrlInboxInsert } from "./types";

export function getFailureInboxContentEntity(
  db: BackendDatabaseClient,
  contentEntityId: string,
) {
  return readPostgrestEffect((signal) =>
    db
      .from("content_entities")
      .select("id, type, external_id, metadata, lifecycle_status")
      .eq("id", contentEntityId)
      .abortSignal(signal)
      .maybeSingle(),
  );
}

export function upsertFailureInboxEntry(
  db: BackendDatabaseClient,
  entry: FailedUrlInboxInsert,
): Effect.Effect<void, unknown> {
  if (entry.user_id) {
    return writePostgrestEffect(() =>
      db
        .from("user_failed_url_inbox")
        .upsert(entry, { onConflict: "user_id,normalized_url" }),
    );
  }

  return Effect.gen(function* () {
    const existing = yield* readPostgrestEffect((signal) =>
      db
        .from("user_failed_url_inbox")
        .select("id")
        .is("user_id", null)
        .eq("normalized_url", entry.normalized_url)
        .limit(1)
        .abortSignal(signal)
        .maybeSingle(),
    );
    if (existing?.id) {
      const { user_id: _userId, ...updates } = entry;
      yield* writePostgrestEffect(() =>
        db.from("user_failed_url_inbox").update(updates).eq("id", existing.id),
      );
      return;
    }
    yield* writePostgrestEffect(() =>
      db.from("user_failed_url_inbox").insert(entry),
    );
  });
}

export function deleteFailureInboxEntry(
  db: BackendDatabaseClient,
  params: {
    normalizedUrl: string;
    userId?: string | null;
  },
): Effect.Effect<void, unknown> {
  return writePostgrestEffect(() => {
    const query = db
      .from("user_failed_url_inbox")
      .delete()
      .eq("normalized_url", params.normalizedUrl);
    return params.userId
      ? query.or(`user_id.eq.${params.userId},user_id.is.null`)
      : query.is("user_id", null);
  });
}
