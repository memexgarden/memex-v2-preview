// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  mapContentIdByTypeDeterministic,
  mapLibraryIdByTypeDeterministic,
} from "./deterministic-ids.ts";
import {
  fetchExistingContentEntityIds,
  fetchExistingLibraryByContentId,
} from "./existing-rows.ts";
import type { StorageClientLike } from "./firestore-client.ts";
import {
  inferImageMimeTypeFromBytes,
  inferImageMimeTypeFromExtension,
  normalizeImageMimeType,
  parseLegacyImageIdentifier,
} from "./legacy-images.ts";
import {
  filterNewContentRowsById,
  isUserContentEntityUserContentConflict,
  offloadContentRowBodies,
} from "./legacy-library-lookup.ts";
import { addWarningToState, advancePhase } from "./migration-state.ts";
import { shouldIncludeByTimestampMs, toEpochMs, toIso } from "./time-window.ts";
import type { MigrationState } from "./types.ts";
import { isStorageBucketMissingError } from "./value-normalization.ts";

export async function stepAssetsPhase(
  deps: WrapperDeps,
  storage: StorageClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const legacyUid = state.legacyFirebaseUid;
  const prefix = `images/${legacyUid}/`;
  let page: Awaited<ReturnType<StorageClientLike["listObjects"]>>;
  try {
    page = await storage.listObjects(prefix, {
      pageSize,
      pageToken: state.cursors?.assets ?? null,
    });
  } catch (error) {
    if (isStorageBucketMissingError(error)) {
      addWarningToState(state, {
        code: "ASSET_BUCKET_MISSING",
        message:
          "Skipping asset migration because Firebase Storage bucket was not found for this project.",
      });
      state.cursors = { ...state.cursors, assets: null };
      advancePhase(state, "content");
      return;
    }
    throw error;
  }

  const contentRows: Record<string, unknown>[] = [];
  const libraryRows: Record<string, unknown>[] = [];
  const assetRows: Array<{
    objectName: string;
    mappedImageId: string;
    extension: string | null;
    sourceContentType?: string;
    legacyId: string;
    contentId: string;
    libraryId: string;
    updatedAt?: string;
  }> = [];

  for (const obj of page.objects) {
    const updatedMs = toEpochMs(obj.updated);
    if (!shouldIncludeByTimestampMs(state, updatedMs)) {
      continue;
    }
    const originalImageFileName = obj.name.split("/").pop();
    if (!originalImageFileName) continue;
    const { legacyId, extension } = parseLegacyImageIdentifier(
      originalImageFileName,
    );
    const contentId = await mapContentIdByTypeDeterministic(
      userId,
      legacyId,
      "image",
    );
    const libraryId = await mapLibraryIdByTypeDeterministic(
      userId,
      legacyId,
      "image",
    );
    assetRows.push({
      objectName: obj.name,
      mappedImageId: contentId,
      extension,
      sourceContentType: obj.contentType,
      legacyId,
      contentId,
      libraryId,
      updatedAt: obj.updated,
    });
  }

  let existingContentIds = new Set<string>();
  let existingLibraryByContentId = new Map<string, string>();
  if (!state.dryRun && assetRows.length > 0) {
    const contentIds = assetRows.map((row) => row.contentId);
    [existingContentIds, existingLibraryByContentId] = await Promise.all([
      fetchExistingContentEntityIds(deps, contentIds),
      fetchExistingLibraryByContentId(deps, userId, contentIds),
    ]);
  }

  for (const asset of assetRows) {
    state.firestoreCounts.assets++;
    const storagePath = `images/${userId}/${asset.mappedImageId}`;

    if (!state.dryRun) {
      try {
        const content = await storage.downloadObject(asset.objectName);
        const detectedContentType =
          normalizeImageMimeType(asset.sourceContentType) ??
          inferImageMimeTypeFromExtension(asset.extension) ??
          inferImageMimeTypeFromBytes(content);
        const contentType = detectedContentType ?? "image/png";
        if (!detectedContentType) {
          addWarningToState(state, {
            code: "ASSET_CONTENT_TYPE_FALLBACK",
            message: `Falling back to image/png for asset ${asset.objectName} because content type could not be determined.`,
            details: { path: storagePath },
          });
        }

        const error = await deps.storage.images
          .uploadImageAsset({
            storagePath: storagePath,
            bytes: content,
            contentType,
          })
          .then(
            () => null,
            (uploadError: Error) => uploadError,
          );

        if (error) {
          addWarningToState(state, {
            code: "ASSET_UPLOAD_FAILED",
            message: `Failed to upload asset ${asset.objectName}: ${error.message}`,
            details: { path: storagePath },
          });
        } else {
          state.migratedCounts.assets++;

          if (!existingContentIds.has(asset.contentId)) {
            const updatedAtIso = toIso(asset.updatedAt);
            contentRows.push({
              id: asset.contentId,
              type: "image",
              user_id: userId,
              external_id: asset.legacyId,
              metadata: { type: "image" },
              created_at: updatedAtIso,
              updated_at: updatedAtIso,
            });
            existingContentIds.add(asset.contentId);
          }

          const existingLibraryId = existingLibraryByContentId.get(
            asset.contentId,
          );
          if (!existingLibraryId) {
            libraryRows.push({
              id: asset.libraryId,
              user_id: userId,
              content_id: asset.contentId,
              created_at: toIso(asset.updatedAt),
            });
            existingLibraryByContentId.set(asset.contentId, asset.libraryId);
          }
        }
      } catch (err) {
        addWarningToState(state, {
          code: "ASSET_MIGRATION_FAILED",
          message: `Failed to migrate asset ${asset.objectName}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        });
      }
    } else {
      state.migratedCounts.assets++;
      state.migratedCounts.content_entities++;
      state.migratedCounts.user_content_entities++;
    }
  }

  if (!state.dryRun && contentRows.length > 0) {
    const { rowsToUpsert, skippedExistingIds } = await filterNewContentRowsById(
      deps,
      contentRows,
    );
    if (skippedExistingIds.length > 0) {
      addWarningToState(state, {
        code: "ASSET_CONTENT_UPSERT_SKIPPED_EXISTING_ID",
        message:
          "Skipping asset content_entities upsert for IDs that already exist with conflicting identity fields; proceeding with user_content_entities linkage.",
        details: { skippedCount: skippedExistingIds.length },
      });
    }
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
    state.migratedCounts.content_entities += rowsToUpsert.length;
  }

  if (!state.dryRun && libraryRows.length > 0) {
    const { error: bulkError } = await deps.db
      .from("user_content_entities")
      .upsert(libraryRows as TablesInsert<"user_content_entities">[], {
        onConflict: "id",
      });
    if (bulkError) {
      addWarningToState(state, {
        code: "ASSET_LIBRARY_UPSERT_FALLBACK_ROW_BY_ROW",
        message:
          "Bulk user_content_entities upsert failed during assets phase; retrying row-by-row.",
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
            code: "ASSET_LIBRARY_UPSERT_SKIPPED_EXISTING_USER_CONTENT",
            message:
              "Skipping asset user_content_entities row because user_id/content_id mapping already exists with a different library id.",
            details: {
              row,
            },
          });
          continue;
        }
        throw rowError;
      }
    }
    state.migratedCounts.user_content_entities += libraryRows.length;
  }

  state.cursors = { ...state.cursors, assets: page.nextPageToken };
  if (!page.nextPageToken) {
    advancePhase(state, "content");
  }
}
