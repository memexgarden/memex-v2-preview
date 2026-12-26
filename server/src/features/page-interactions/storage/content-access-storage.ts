import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  readAllRowsEffect,
  READ_PAGE_SIZE,
  readPostgrestEffect,
} from "../../core/storage/backend-read-query";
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

// The runtime cannot execute memex_user_can_read_tag. Page both sources
// of access and fetch only the fields needed for the note check.
export function listNoteTagViews(db: BackendDatabaseClient, userId: string) {
  return Effect.gen(function* () {
    const owned = yield* readAllRowsEffect(({ afterId, signal }) =>
      db
        .from("views")
        .select("id,user_id,scope")
        .eq("user_id", userId)
        .gt("id", afterId)
        .order("id")
        .limit(READ_PAGE_SIZE)
        .abortSignal(signal),
    );
    const granted = yield* readAllRowsEffect(({ afterId, signal }) =>
      db
        .from("shared_resource_grants")
        .select("id,shared_resources!inner(views!inner(id,user_id,scope))")
        .eq("grantee_user_id", userId)
        .is("revoked_at", null)
        .eq("shared_resources.resource_type", "view")
        .gt("id", afterId)
        .order("id")
        .limit(READ_PAGE_SIZE)
        .abortSignal(signal),
    );
    return [...owned, ...granted.map((row) => row.shared_resources.views)];
  });
}

export function hasNoteTagWriter(
  db: BackendDatabaseClient,
  params: { userId: string; viewIds: string[] },
) {
  return readByIdsEffect(params.viewIds, (ids, signal) =>
    db
      .from("shared_resource_grants")
      .select("id,shared_resources!inner(view_id)")
      .eq("grantee_user_id", params.userId)
      .eq("role", "writer")
      .is("revoked_at", null)
      .eq("shared_resources.resource_type", "view")
      .in("shared_resources.view_id", ids)
      .limit(1)
      .abortSignal(signal),
  ).pipe(Effect.map((rows) => rows.length > 0));
}
