import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { readByIdsEffect } from "../../core/storage/read-by-ids";

export function listAccessibleContentIds(
  db: BackendDatabaseClient,
  params: { userId: string; contentIds: string[] },
): Effect.Effect<string[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .rpc("memex_accessible_content_ids", {
        p_user_id: params.userId,
        p_content_ids: params.contentIds,
      })
      .abortSignal(signal),
  ).pipe(Effect.map((ids) => ids ?? []));
}

export function listLinkedContentIds(
  db: BackendDatabaseClient,
  sourceId: string,
): Effect.Effect<string[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("content_entities_relationships")
      .select("target_id")
      .eq("source_id", sourceId)
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows.map((row) => row.target_id)));
}

export function listNotesThatLinkTo(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<Array<{ user_id: string | null; private: boolean }>, unknown> {
  return Effect.gen(function* () {
    const links = yield* readPostgrestEffect((signal) =>
      db
        .from("content_entities_relationships")
        .select("source_id")
        .eq("target_id", contentEntityId)
        .abortSignal(signal),
    );
    const notes = yield* readByIdsEffect(
      links.map((link) => link.source_id),
      (batch, signal) =>
        db
          .from("content_entities")
          .select("user_id, private:metadata->>private")
          .in("id", batch)
          .eq("type", "annotation")
          .abortSignal(signal),
    );
    return notes.map((note) => ({
      user_id: note.user_id,
      private: note.private === "true",
    }));
  });
}
