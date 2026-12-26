import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attemptWrite } from "../../core/utils/attempt";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import type {
  SaveAnnotation,
  SaveAnnotationParams,
  SegmentPages,
} from "./types";

type Rpc = (name: string, args: Record<string, unknown>) => unknown;

/**
 * The save of all runtimes links a note to each page of a text segment that
 * the note names. Accounts share segments, so `closedPageIds` names the pages
 * that this note must not link to. They leave the write itself, so that the
 * link never exists.
 */
export function saveAnnotationWithRelationships(
  deps: { db: BackendDatabaseClient; saveAnnotation: SaveAnnotation },
  { closedPageIds, ...params }: SaveAnnotationParams,
): Effect.Effect<void, unknown> {
  const { db, saveAnnotation } = deps;
  if (closedPageIds.length === 0) {
    return attemptWrite(() => saveAnnotation(db, params));
  }
  const closed = new Set(closedPageIds);
  const rpc: Rpc = (name, args) =>
    (db.rpc as Rpc).call(
      db,
      name,
      name === "save_annotation_with_relationships"
        ? {
            ...args,
            p_relationships: (
              args.p_relationships as { target_content_id: string }[]
            ).filter((link) => !closed.has(link.target_content_id)),
          }
        : args,
    );
  const client: BackendDatabaseClient = Object.create(db, {
    rpc: { value: rpc },
  });
  return attemptWrite(() => saveAnnotation(client, params));
}

/** The pages of each stored selector among the references of a note. */
export function listSegmentPages(
  db: BackendDatabaseClient,
  params: { userId: string; referenceIds: string[] },
): Effect.Effect<SegmentPages[], unknown> {
  const { userId, referenceIds } = params;
  return Effect.gen(function* () {
    // A reference can name the library entry of a selector.
    const entries = yield* readByIdsEffect(referenceIds, (batch, signal) =>
      db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", userId)
        .in("id", batch)
        .abortSignal(signal),
    );
    const contentIds = new Set([
      ...referenceIds,
      ...entries.map((entry) => entry.content_id),
    ]);
    const selectors = yield* readByIdsEffect([...contentIds], (batch, signal) =>
      db
        .from("content_entities")
        .select("id")
        .in("id", batch)
        .eq("type", "selector")
        .abortSignal(signal),
    );
    return yield* Effect.forEach(selectors, ({ id }) =>
      Effect.gen(function* () {
        const links = yield* readPostgrestEffect((signal) =>
          db
            .from("content_entities_relationships")
            .select("target_id")
            .eq("source_id", id)
            .abortSignal(signal),
        );
        const pages = yield* readByIdsEffect(
          links.map((link) => link.target_id),
          (batch, signal) =>
            db
              .from("content_entities")
              .select("id")
              .in("id", batch)
              .neq("type", "selector")
              .abortSignal(signal),
        );
        return { segmentId: id, pageIds: pages.map((page) => page.id) };
      }),
    );
  });
}
