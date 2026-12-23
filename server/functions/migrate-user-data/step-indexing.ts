import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect.ts";
import {
  indexContent,
  type IndexContentPayload,
} from "~/features/search/handlers/index-content.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  INDEXING_ENTITY_TIMEOUT_MS,
  INDEXING_STEP_LIMIT,
} from "./migration-constants.ts";
import { addWarningToState, completeMigration } from "./migration-state.ts";
import type { MigrationState } from "./types.ts";

/**
 * Fails at the deadline without a wait for the indexing. The signal stops the
 * steps that have not started. A write that started finishes on its own, and
 * its result cannot reach the migration state.
 */
function indexEntityWithDeadline(
  payload: IndexContentPayload,
  deps: WrapperDeps,
): Promise<void> {
  const stop = new AbortController();
  return runBoundaryEffect(
    Effect.tryPromise({
      try: () => indexContent(payload, deps, { signal: stop.signal }),
      catch: (error) => error,
    }).pipe(
      Effect.timeoutOrElse({
        duration: INDEXING_ENTITY_TIMEOUT_MS,
        orElse: () =>
          Effect.suspend(() => {
            const error = new Error(
              `Indexing timed out after ${INDEXING_ENTITY_TIMEOUT_MS}ms`,
            );
            stop.abort(error);
            return Effect.fail(error);
          }),
      }),
      Effect.asVoid,
    ),
  );
}

export async function stepIndexingPhase(
  deps: WrapperDeps,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  if (state.skipIndexing) {
    completeMigration(state);
    return;
  }
  // Delta runs should not reindex the full library. The full pre-migration
  // run is responsible for baseline indexing, while delta focuses on data
  // synchronization and completion.
  if (state.mode === "delta") {
    completeMigration(state);
    return;
  }
  const effectivePageSize = Math.min(pageSize, INDEXING_STEP_LIMIT);
  let query = deps.db
    .from("user_content_entities")
    .select("content_id, content_entities!inner(id, type)")
    .eq("user_id", userId);

  const indexingCursor = state.cursors?.indexing;
  if (typeof indexingCursor === "string" && indexingCursor.trim() !== "") {
    query = query.gt("content_id", indexingCursor);
  }

  const { data: libraryRows, error } = await query
    .order("content_id", { ascending: true })
    .limit(effectivePageSize);

  if (error) {
    throw new Error(`Failed to fetch entities for indexing: ${error.message}`);
  }

  const contentItems = (libraryRows ?? [])
    .map((row) => {
      const contentEntity = row.content_entities;
      if (!contentEntity || Array.isArray(contentEntity)) {
        return null;
      }
      return {
        id: String(contentEntity.id),
        type: String(contentEntity.type),
      };
    })
    .filter((item): item is { id: string; type: string } => item != null);

  if (!contentItems || contentItems.length === 0) {
    completeMigration(state);
    return;
  }

  for (const item of contentItems) {
    if (!state.dryRun) {
      try {
        await indexEntityWithDeadline(
          {
            entity_id: item.id,
            type: item.type,
            user_id: userId,
            force: true,
            skip_embeddings: Boolean(state.skipEmbeddings),
          },
          deps,
        );
        state.migratedCounts.indexed_entities++;
      } catch (err) {
        addWarningToState(state, {
          code: "INDEXING_FAILED",
          message: `Failed to index entity ${item.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
          details: { entityId: item.id, type: item.type },
        });
      }
    } else {
      state.migratedCounts.indexed_entities++;
    }

    state.cursors = {
      ...state.cursors,
      indexing: item.id,
    };
  }

  if (contentItems.length < effectivePageSize) {
    completeMigration(state);
  }
}
