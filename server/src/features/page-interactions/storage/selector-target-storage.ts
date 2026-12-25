import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";
import type { SelectorTargetLink } from "./types";

/** Adds the link, or gives an existing one the time of this save. */
export function saveSelectorTarget(
  db: BackendDatabaseClient,
  params: { selectorId: string; targetId: string },
): Effect.Effect<void, unknown> {
  return writePostgrestEffect(() =>
    db.from("content_entities_relationships").upsert(
      {
        source_id: params.selectorId,
        target_id: params.targetId,
        relationship_type: "selector",
        // PostgreSQL reads "now" as its own time, so all links use one clock.
        created_at: "now",
      },
      { onConflict: "source_id,target_id,relationship_type" },
    ),
  );
}

/** The links of a selector to its pages, the last saved one first. */
export function listSelectorTargets(
  db: BackendDatabaseClient,
  selectorId: string,
): Effect.Effect<SelectorTargetLink[], unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("content_entities_relationships")
      .select("id, created_at")
      .eq("source_id", selectorId)
      .eq("relationship_type", "selector")
      .order("created_at", { ascending: false })
      .abortSignal(signal),
  );
}

/** Whether more than one account has this content in the library. */
export function isInSeveralLibraries(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Effect.Effect<boolean, unknown> {
  return readPostgrestEffect((signal) =>
    db
      .from("user_content_entities")
      .select("user_id")
      .eq("content_id", contentEntityId)
      .limit(2)
      .abortSignal(signal),
  ).pipe(Effect.map((entries) => entries.length > 1));
}

/** Deletes the given links that nobody saved again since `savedBefore`. */
export function deleteSelectorTargets(
  db: BackendDatabaseClient,
  params: { linkIds: string[]; savedBefore: string },
): Effect.Effect<void, unknown> {
  return writePostgrestEffect(() =>
    db
      .from("content_entities_relationships")
      .delete()
      .in("id", params.linkIds)
      .lt("created_at", params.savedBefore),
  );
}
