// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import type { ContentPhaseRows } from "./content-phase-rows.ts";
import {
  fetchExistingLibraryIds,
  fetchExistingTagIds,
} from "./existing-rows.ts";
import {
  filterNewContentRowsById,
  isUserContentEntityUserContentConflict,
  offloadContentRowBodies,
} from "./legacy-library-lookup.ts";
import { addWarningToState } from "./migration-state.ts";
import type { MigrationState } from "./types.ts";

export async function persistContentEntityRows(input: {
  deps: WrapperDeps;
  state: MigrationState;
  contentRows: Record<string, unknown>[];
}): Promise<number> {
  const { deps, state, contentRows } = input;
  let persistedContentCount = contentRows.length;
  if (!state.dryRun && contentRows.length > 0) {
    const { rowsToUpsert, skippedExistingIds } = await filterNewContentRowsById(
      deps,
      contentRows,
    );
    if (skippedExistingIds.length > 0) {
      addWarningToState(state, {
        code: "CONTENT_ENTITY_UPSERT_SKIPPED_EXISTING_ID",
        message:
          "Skipping content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.",
        details: {
          skippedCount: skippedExistingIds.length,
        },
      });
    }
    persistedContentCount = rowsToUpsert.length;
    if (rowsToUpsert.length > 0) {
      const { error } = await deps.db
        .from("content_entities")
        .upsert(
          (await offloadContentRowBodies(
            deps,
            rowsToUpsert,
          )) as TablesInsert<"content_entities">[],
          {
            onConflict: "id",
          },
        );
      if (error) throw error;
    }
  }
  return persistedContentCount;
}

export async function persistLibraryRows(input: {
  deps: WrapperDeps;
  state: MigrationState;
  libraryRows: Record<string, unknown>[];
}): Promise<void> {
  const { deps, state, libraryRows } = input;
  if (!state.dryRun && libraryRows.length > 0) {
    const { error: bulkError } = await deps.db
      .from("user_content_entities")
      .upsert(libraryRows as TablesInsert<"user_content_entities">[], {
        onConflict: "id",
      });
    if (bulkError) {
      addWarningToState(state, {
        code: "LIBRARY_UPSERT_FALLBACK_ROW_BY_ROW",
        message:
          "Bulk user_content_entities upsert failed during content phase; retrying row-by-row.",
        details: {
          reason: bulkError.message,
          rowCount: libraryRows.length,
        },
      });
      for (const row of libraryRows) {
        const { error: rowError } = await deps.db
          .from("user_content_entities")
          .upsert(row as TablesInsert<"user_content_entities">, {
            onConflict: "id",
          });
        if (!rowError) {
          continue;
        }
        if (isUserContentEntityUserContentConflict(rowError)) {
          addWarningToState(state, {
            code: "LIBRARY_UPSERT_SKIPPED_EXISTING_USER_CONTENT",
            message:
              "Skipping user_content_entities row because user_id/content_id mapping already exists with a different library id.",
            details: {
              row,
            },
          });
          continue;
        }
        throw rowError;
      }
    }
  }
}

export async function persistTagRelationRows(input: {
  deps: WrapperDeps;
  state: MigrationState;
  userId: string;
  relationRows: ContentPhaseRows["relationRows"];
  tagIdsForValidation: string[];
}): Promise<void> {
  const { deps, state, userId, relationRows, tagIdsForValidation } = input;
  if (!state.dryRun && relationRows.length > 0) {
    const [existingTagIds, existingLibraryIds] = await Promise.all([
      fetchExistingTagIds(deps, userId, tagIdsForValidation),
      fetchExistingLibraryIds(
        deps,
        userId,
        relationRows.map((row) => row.user_library_id),
      ),
    ]);
    const filtered = relationRows.filter((row) => {
      if (!existingLibraryIds.has(row.user_library_id)) {
        addWarningToState(state, {
          code: "TAG_RELATION_SKIPPED",
          message:
            "Skipping tag relation due to missing library mapping in user_content_entities",
          details: row,
        });
        return false;
      }
      if (existingTagIds.has(row.tag_id)) return true;
      addWarningToState(state, {
        code: "TAG_RELATION_SKIPPED",
        message:
          "Skipping tag relation due to missing tag mapping in user_tags",
        details: row,
      });
      return false;
    });
    if (filtered.length > 0) {
      // A trigger fills content_entity_id and user_id from user_library_id.
      const { error } = await deps.db
        .from("user_content_entity_tags")
        .upsert(filtered as TablesInsert<"user_content_entity_tags">[], {
          onConflict: "user_library_id,tag_id",
        });
      if (error) throw error;
      state.migratedCounts.user_content_entity_tags += filtered.length;
    }
  } else {
    state.migratedCounts.user_content_entity_tags += relationRows.length;
  }
}
