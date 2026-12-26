// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import { startChatThreadIndexing } from "~/features/core/live/chat-thread-indexing.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import { fetchExistingLibraryIds } from "./existing-rows.ts";
import {
  filterNewContentRowsById,
  offloadContentRowBodies,
} from "./legacy-library-lookup.ts";
import { addWarningToState } from "./migration-state.ts";
import type {
  ThreadReferenceRow,
  ThreadRowAccumulator,
} from "./thread-row-accumulator.ts";
import type { MigrationState } from "./types.ts";

async function upsertThreadContentRowsWithFallback(input: {
  deps: WrapperDeps;
  state: MigrationState;
  contentRows: Record<string, unknown>[];
  batchLabel: string;
}): Promise<number> {
  const { deps, state, contentRows, batchLabel } = input;
  if (contentRows.length === 0) return 0;
  const rows = await offloadContentRowBodies(deps, contentRows);
  const { error: bulkError } = await deps.db
    .from("content_entities")
    .upsert(rows as TablesInsert<"content_entities">[], { onConflict: "id" });
  if (!bulkError) {
    return rows.length;
  }
  addWarningToState(state, {
    code: "THREAD_CONTENT_BULK_UPSERT_FAILED",
    message: `Bulk upsert failed for thread content rows (${batchLabel}). Falling back to row-by-row upsert: ${bulkError.message}`,
    details: { rowCount: rows.length, batch: batchLabel },
  });
  let persisted = 0;
  for (const row of rows) {
    const { error: rowError } = await deps.db
      .from("content_entities")
      .upsert(row as TablesInsert<"content_entities">, { onConflict: "id" });
    if (rowError) {
      throw new Error(
        `Failed to upsert thread content rows (${batchLabel}): ${rowError.message}`,
        { cause: rowError },
      );
    }
    persisted += 1;
  }
  return persisted;
}

async function upsertThreadLibraryRowsWithFallback(input: {
  deps: WrapperDeps;
  state: MigrationState;
  rows: Record<string, unknown>[];
  batchLabel: string;
}): Promise<number> {
  const { deps, state, rows, batchLabel } = input;
  if (rows.length === 0) return 0;
  const { error: bulkError } = await deps.db
    .from("user_content_entities")
    .upsert(rows as TablesInsert<"user_content_entities">[], {
      onConflict: "user_id,content_id",
    });
  if (!bulkError) {
    return rows.length;
  }
  addWarningToState(state, {
    code: "THREAD_LIBRARY_BULK_UPSERT_FAILED",
    message: `Bulk upsert failed for thread library rows (${batchLabel}). Falling back to row-by-row upsert: ${bulkError.message}`,
    details: { rowCount: rows.length, batch: batchLabel },
  });
  let persisted = 0;
  for (const row of rows) {
    const { error: rowError } = await deps.db
      .from("user_content_entities")
      .upsert(row as TablesInsert<"user_content_entities">, {
        onConflict: "user_id,content_id",
      });
    if (rowError) {
      throw new Error(
        `Failed to upsert thread library rows (${batchLabel}): ${rowError.message}`,
        { cause: rowError },
      );
    }
    persisted += 1;
  }
  return persisted;
}

async function persistThreadReferenceRows(input: {
  deps: WrapperDeps;
  state: MigrationState;
  userId: string;
  dedupedReferenceRows: ThreadReferenceRow[];
  messageCountByThreadId: Map<string, number>;
}): Promise<number> {
  const { deps, state, userId, dedupedReferenceRows, messageCountByThreadId } =
    input;
  let persistedReferenceCount = 0;
  if (!state.dryRun && dedupedReferenceRows.length > 0) {
    const allLibraryIds = dedupedReferenceRows.flatMap((r) => [
      r.source_library_id,
      r.target_library_id,
    ]);
    const existing = await fetchExistingLibraryIds(deps, userId, allLibraryIds);
    const filtered = dedupedReferenceRows.filter((row) => {
      const sourceExists = existing.has(row.source_library_id);
      const targetExists = existing.has(row.target_library_id);
      if (sourceExists && targetExists) {
        return true;
      }
      const skipDetails = {
        ...row,
        missing_source: !sourceExists,
        missing_target: !targetExists,
        thread_message_count:
          messageCountByThreadId.get(row.debug_thread_id) ?? null,
      };
      console.warn(
        `[migrate-user-data][threads][THREAD_REFERENCE_SKIPPED] ${JSON.stringify(
          skipDetails,
        )}`,
      );
      addWarningToState(state, {
        code: "THREAD_REFERENCE_SKIPPED",
        message:
          "Skipping thread reference due to missing source or target library row",
        details: skipDetails,
      });
      return false;
    });
    if (filtered.length > 0) {
      const insertRows = filtered.map((row) => ({
        user_id: userId,
        source_library_id: row.source_library_id,
        target_library_id: row.target_library_id,
      }));
      const { error: bulkError } = await deps.db
        .from("user_content_entity_references")
        .upsert(
          insertRows as TablesInsert<"user_content_entity_references">[],
          {
            onConflict: "source_library_id,target_library_id",
          },
        );
      if (!bulkError) {
        persistedReferenceCount += insertRows.length;
      } else {
        addWarningToState(state, {
          code: "THREAD_REFERENCE_BULK_UPSERT_FAILED",
          message: `Bulk upsert failed for thread reference rows. Falling back to row-by-row upsert: ${bulkError.message}`,
          details: { rowCount: insertRows.length },
        });
        for (const row of insertRows) {
          const { error: rowError } = await deps.db
            .from("user_content_entity_references")
            .upsert(row as TablesInsert<"user_content_entity_references">, {
              onConflict: "source_library_id,target_library_id",
            });
          if (rowError) {
            throw new Error(
              `Failed to upsert thread references: ${rowError.message}`,
              { cause: rowError },
            );
          }
          persistedReferenceCount += 1;
        }
      }
    }
  } else if (state.dryRun) {
    persistedReferenceCount = dedupedReferenceRows.length;
  }
  return persistedReferenceCount;
}

export async function persistThreadRows(input: {
  deps: WrapperDeps;
  state: MigrationState;
  userId: string;
  acc: ThreadRowAccumulator;
}): Promise<{
  contentEntities: number;
  libraryEntities: number;
  references: number;
}> {
  const { deps, state, userId, acc } = input;
  const {
    unsavedContentRows,
    unsavedLibraryRows,
    selectorContentRows,
    selectorLibraryRows,
    threadContentRows,
    threadLibraryRows,
    referenceRows,
    messageCountByThreadId,
  } = acc;
  const dedupeRowsById = (
    rows: Record<string, unknown>[],
  ): Record<string, unknown>[] => [
    ...new Map(rows.map((row) => [String(row.id), row])).values(),
  ];
  const dedupedUnsavedContentRows = dedupeRowsById(unsavedContentRows);
  const dedupedSelectorContentRows = dedupeRowsById(selectorContentRows);
  const dedupedThreadContentRows = dedupeRowsById(threadContentRows);
  const dedupedUnsavedLibraryRows = dedupeRowsById(unsavedLibraryRows);
  const dedupedSelectorLibraryRows = dedupeRowsById(selectorLibraryRows);
  const dedupedThreadLibraryRows = dedupeRowsById(threadLibraryRows);
  const dedupedContentRows = [
    ...dedupedUnsavedContentRows,
    ...dedupedSelectorContentRows,
    ...dedupedThreadContentRows,
  ];
  const dedupedLibraryRows = [
    ...dedupedUnsavedLibraryRows,
    ...dedupedSelectorLibraryRows,
    ...dedupedThreadLibraryRows,
  ];
  const dedupedReferenceRows = [
    ...new Map(
      referenceRows.map((row) => [
        `${row.source_library_id}|${row.target_library_id}`,
        row,
      ]),
    ).values(),
  ];
  const {
    rowsToUpsert: dedupedContentRowsToUpsert,
    skippedExistingIds: skippedThreadContentExistingIds,
  } = !state.dryRun
    ? await filterNewContentRowsById(deps, dedupedContentRows)
    : {
        rowsToUpsert: dedupedContentRows,
        skippedExistingIds: [] as string[],
      };
  if (skippedThreadContentExistingIds.length > 0) {
    addWarningToState(state, {
      code: "THREAD_CONTENT_UPSERT_SKIPPED_EXISTING_ID",
      message:
        "Skipping thread content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.",
      details: { skippedCount: skippedThreadContentExistingIds.length },
    });
  }

  const upsertableContentIds = new Set(
    dedupedContentRowsToUpsert.map((row) => String(row.id)),
  );
  const unsavedContentRowsToUpsert = dedupedUnsavedContentRows.filter((row) =>
    upsertableContentIds.has(String(row.id)),
  );
  const selectorContentRowsToUpsert = dedupedSelectorContentRows.filter((row) =>
    upsertableContentIds.has(String(row.id)),
  );
  const threadContentRowsToUpsert = dedupedThreadContentRows.filter((row) =>
    upsertableContentIds.has(String(row.id)),
  );

  let persistedContentCount = 0;
  let persistedLibraryCount = 0;

  // Persist order is explicit: unsaved targets -> selectors -> chat threads -> references.
  if (!state.dryRun) {
    persistedContentCount += await upsertThreadContentRowsWithFallback({
      deps,
      state,
      contentRows: unsavedContentRowsToUpsert,
      batchLabel: "unsavedTargets",
    });
    persistedLibraryCount += await upsertThreadLibraryRowsWithFallback({
      deps,
      state,
      rows: dedupedUnsavedLibraryRows,
      batchLabel: "unsavedTargets",
    });
    persistedContentCount += await upsertThreadContentRowsWithFallback({
      deps,
      state,
      contentRows: selectorContentRowsToUpsert,
      batchLabel: "selectors",
    });
    persistedLibraryCount += await upsertThreadLibraryRowsWithFallback({
      deps,
      state,
      rows: dedupedSelectorLibraryRows,
      batchLabel: "selectors",
    });
    persistedContentCount += await upsertThreadContentRowsWithFallback({
      deps,
      state,
      contentRows: threadContentRowsToUpsert,
      batchLabel: "chatThread",
    });
    persistedLibraryCount += await upsertThreadLibraryRowsWithFallback({
      deps,
      state,
      rows: dedupedThreadLibraryRows,
      batchLabel: "chatThread",
    });
  }

  const persistedReferenceCount = await persistThreadReferenceRows({
    deps,
    state,
    userId,
    dedupedReferenceRows,
    messageCountByThreadId,
  });

  // The indexing step of a full run includes the chats; a delta run has none.
  if (state.mode === "delta" && !state.dryRun && !state.skipIndexing) {
    for (const row of threadContentRowsToUpsert) {
      startChatThreadIndexing(deps, String(row.id));
    }
  }

  return {
    contentEntities: state.dryRun
      ? dedupedContentRowsToUpsert.length
      : persistedContentCount,
    libraryEntities: state.dryRun
      ? dedupedLibraryRows.length
      : persistedLibraryCount,
    references: persistedReferenceCount,
  };
}
