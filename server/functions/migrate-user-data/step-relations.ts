// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import { fetchExistingLibraryIds } from "./existing-rows.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import { type LegacyLibraryLookup, legacyLookupKey } from "./index-helpers";
import {
  normalizePotentialImageLegacyReferenceId,
  parseLegacyImageIdentifier,
} from "./legacy-images.ts";
import {
  dedupeReferencePairs,
  resolveLibraryIdFromLegacyLookup,
  resolveLibraryIdsForLegacyEntries,
  selectorTargetLegacyIdFromRaw,
  selectorTargetTypeHint,
  selectorTypeFromRaw,
} from "./legacy-library-lookup.ts";
import { IN_QUERY_CHUNK_SIZE } from "./migration-constants.ts";
import { addWarningToState, advancePhase } from "./migration-state.ts";
import { shouldIncludeDocByWindow } from "./time-window.ts";
import type { MigrationState } from "./types.ts";
import {
  chunkValues,
  normalizeContentType,
  normalizeLegacyIdForType,
} from "./value-normalization.ts";

export async function stepRelationsPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const targetContentEntityId = state.targetContentEntityId?.trim();
  const relationContentCursor = state.cursors?.relationContent ?? null;
  if (relationContentCursor !== "__done__") {
    const page = await firestore.listCollectionDocsPage(
      `users/${state.legacyFirebaseUid}/contentEntities`,
      {
        pageSize,
        pageToken:
          relationContentCursor === "__start__" ? null : relationContentCursor,
      },
    );
    const refs: Array<{
      source_library_id: string;
      target_library_id: string;
    }> = [];
    const allLibraryIds: string[] = [];
    const docsToMigrate = page.docs.filter((contentDoc) =>
      shouldIncludeDocByWindow(state, contentDoc),
    );
    const filteredDocsToMigrate = targetContentEntityId
      ? docsToMigrate.filter((contentDoc) => {
          if (contentDoc.id === targetContentEntityId) {
            return true;
          }
          const type = normalizeContentType(contentDoc.data.type);
          if (type !== "image") {
            return false;
          }
          return (
            parseLegacyImageIdentifier(contentDoc.id).legacyId ===
            targetContentEntityId
          );
        })
      : docsToMigrate;
    const lookupEntries: LegacyLibraryLookup[] = [];
    const selectorTargetLegacyIds = new Set<string>();
    for (const contentDoc of filteredDocsToMigrate) {
      const raw = contentDoc.data;
      const type = normalizeContentType(raw.type);
      const sourceLegacyId = normalizeLegacyIdForType(contentDoc.id, type);
      lookupEntries.push({
        legacyId: sourceLegacyId,
        typeHint: type,
      });
      if (type === "annotation") {
        const rawAnnotationReferenceTargetLegacyIds =
          (Array.isArray(raw.referenceContentIds) && raw.referenceContentIds) ||
          (Array.isArray(raw.reference_content_ids) &&
            raw.reference_content_ids) ||
          [];
        const annotationReferenceTargetLegacyIds =
          rawAnnotationReferenceTargetLegacyIds
            .map((value) => normalizePotentialImageLegacyReferenceId(value))
            .filter((value): value is string => value != null);
        const selectorsRaw = raw.selectors;
        if (selectorsRaw && typeof selectorsRaw === "object") {
          for (const [selectorKey, selectorValue] of Object.entries(
            selectorsRaw as Record<string, unknown>,
          )) {
            if (!selectorValue || typeof selectorValue !== "object") {
              continue;
            }
            const selectorObj = selectorValue as Record<string, unknown>;
            const selectorLegacyId =
              (typeof selectorObj.selectorId === "string" &&
                selectorObj.selectorId) ||
              (typeof selectorObj.id === "string" && selectorObj.id) ||
              selectorKey;
            const selectorType = selectorTypeFromRaw(selectorObj);
            const targetLegacyContentId =
              selectorTargetLegacyIdFromRaw(selectorObj, sourceLegacyId) ??
              sourceLegacyId;
            lookupEntries.push({
              legacyId: selectorLegacyId,
              typeHint: "selector",
            });
            const targetTypeHint = selectorTargetTypeHint(selectorType);
            if (targetTypeHint) {
              lookupEntries.push({
                legacyId: targetLegacyContentId,
                typeHint: targetTypeHint,
              });
            }
            lookupEntries.push({ legacyId: targetLegacyContentId });
            selectorTargetLegacyIds.add(targetLegacyContentId);
          }
        }
      }
      const rawRefIds =
        (Array.isArray(raw.referenceContentIds) && raw.referenceContentIds) ||
        (Array.isArray(raw.reference_content_ids) &&
          raw.reference_content_ids) ||
        [];
      for (const targetLegacyId of rawRefIds) {
        const normalizedTargetLegacyId =
          normalizePotentialImageLegacyReferenceId(targetLegacyId);
        if (!normalizedTargetLegacyId) continue;
        lookupEntries.push({ legacyId: normalizedTargetLegacyId });
      }
    }
    const annotationTargetLegacyIds = new Set<string>();
    const selectorTargetLegacyIdsList = [...selectorTargetLegacyIds];
    for (const idsChunk of chunkValues(
      selectorTargetLegacyIdsList,
      IN_QUERY_CHUNK_SIZE,
    )) {
      const { data, error } = await deps.db
        .from("content_entities")
        .select("external_id")
        .eq("type", "annotation")
        .in("external_id", idsChunk);
      if (error) throw error;
      for (const row of data ?? []) {
        if (
          typeof row.external_id === "string" &&
          row.external_id.trim() !== ""
        ) {
          annotationTargetLegacyIds.add(row.external_id);
        }
      }
    }
    const resolvedLibraryIdsByLegacy = await resolveLibraryIdsForLegacyEntries(
      deps,
      userId,
      lookupEntries,
    );
    const resolveLibraryId = (
      legacyId: string,
      typeHint?: string,
    ): string | null =>
      resolvedLibraryIdsByLegacy.get(legacyLookupKey({ legacyId, typeHint })) ??
      resolvedLibraryIdsByLegacy.get(legacyLookupKey({ legacyId })) ??
      null;

    for (const contentDoc of filteredDocsToMigrate) {
      const raw = contentDoc.data;
      const type = normalizeContentType(raw.type);
      const sourceLegacyId = normalizeLegacyIdForType(contentDoc.id, type);
      const sourceLibraryId = resolveLibraryId(sourceLegacyId, type);
      if (!sourceLibraryId) {
        addWarningToState(state, {
          code: "REFERENCE_SKIPPED",
          message:
            "Skipping reference source due to missing source library row",
          details: {
            legacyId: contentDoc.id,
            type,
          },
        });
        continue;
      }

      if (type === "annotation") {
        const rawAnnotationReferenceTargetLegacyIds =
          (Array.isArray(raw.referenceContentIds) && raw.referenceContentIds) ||
          (Array.isArray(raw.reference_content_ids) &&
            raw.reference_content_ids) ||
          [];
        const annotationReferenceTargetLegacyIds =
          rawAnnotationReferenceTargetLegacyIds
            .map((value) => normalizePotentialImageLegacyReferenceId(value))
            .filter((value): value is string => value != null);
        const selectorsRaw = raw.selectors;
        if (selectorsRaw && typeof selectorsRaw === "object") {
          for (const [selectorKey, selectorValue] of Object.entries(
            selectorsRaw as Record<string, unknown>,
          )) {
            if (!selectorValue || typeof selectorValue !== "object") {
              continue;
            }
            const selectorObj = selectorValue as Record<string, unknown>;
            const selectorLegacyId =
              (typeof selectorObj.selectorId === "string" &&
                selectorObj.selectorId) ||
              (typeof selectorObj.id === "string" && selectorObj.id) ||
              selectorKey;
            const selectorType = selectorTypeFromRaw(selectorObj);
            const targetLegacyContentId =
              selectorTargetLegacyIdFromRaw(selectorObj, sourceLegacyId) ??
              sourceLegacyId;
            let normalizedTargetLegacyContentId = targetLegacyContentId;
            if (
              annotationTargetLegacyIds.has(normalizedTargetLegacyContentId)
            ) {
              const fallbackTargetLegacyId =
                annotationReferenceTargetLegacyIds.find(
                  (id): id is string =>
                    typeof id === "string" &&
                    id.trim() !== "" &&
                    !annotationTargetLegacyIds.has(id),
                );
              if (fallbackTargetLegacyId) {
                normalizedTargetLegacyContentId = fallbackTargetLegacyId;
                addWarningToState(state, {
                  code: "ANNOTATION_SELECTOR_TARGET_CORRECTED",
                  message:
                    "Selector target pointed to annotation ID; corrected target using annotation referenceContentIds fallback.",
                  details: {
                    annotationLegacyId: contentDoc.id,
                    selectorLegacyId,
                    originalTargetLegacyContentId: targetLegacyContentId,
                    fallbackTargetLegacyId,
                  },
                });
              } else {
                addWarningToState(state, {
                  code: "REFERENCE_SKIPPED",
                  message:
                    "Skipping annotation selector relation because selector target points to annotation ID and no fallback target exists.",
                  details: {
                    annotationLegacyId: contentDoc.id,
                    selectorLegacyId,
                    originalTargetLegacyContentId: targetLegacyContentId,
                  },
                });
                continue;
              }
            }
            const selectorLibraryId = resolveLibraryId(
              selectorLegacyId,
              "selector",
            );
            const targetLibraryId =
              resolveLibraryIdFromLegacyLookup(resolvedLibraryIdsByLegacy, {
                legacyId: normalizedTargetLegacyContentId,
                typeHint: selectorTargetTypeHint(selectorType),
              }) ?? resolveLibraryId(normalizedTargetLegacyContentId);
            if (!selectorLibraryId || !targetLibraryId) {
              addWarningToState(state, {
                code: "REFERENCE_SKIPPED",
                message:
                  "Skipping annotation selector relation due to missing selector or target library row",
                details: {
                  sourceLegacyId: contentDoc.id,
                  selectorLegacyId,
                  targetLegacyContentId: normalizedTargetLegacyContentId,
                },
              });
              continue;
            }

            // web/content -> annotation
            refs.push({
              source_library_id: targetLibraryId,
              target_library_id: sourceLibraryId,
            });
            // annotation -> selector
            refs.push({
              source_library_id: sourceLibraryId,
              target_library_id: selectorLibraryId,
            });
            // selector -> web/content
            refs.push({
              source_library_id: selectorLibraryId,
              target_library_id: targetLibraryId,
            });
            allLibraryIds.push(
              sourceLibraryId,
              selectorLibraryId,
              targetLibraryId,
            );
          }
        }
      }

      const rawRefIds =
        (Array.isArray(raw.referenceContentIds) && raw.referenceContentIds) ||
        (Array.isArray(raw.reference_content_ids) &&
          raw.reference_content_ids) ||
        [];
      for (const targetLegacyId of rawRefIds) {
        const normalizedTargetLegacyId =
          normalizePotentialImageLegacyReferenceId(targetLegacyId);
        if (!normalizedTargetLegacyId) continue;
        const targetLibraryId = resolveLibraryId(normalizedTargetLegacyId);
        if (!targetLibraryId) {
          addWarningToState(state, {
            code: "REFERENCE_SKIPPED",
            message: "Skipping reference due to missing target library row",
            details: {
              sourceLegacyId: contentDoc.id,
              targetLegacyId: normalizedTargetLegacyId,
            },
          });
          continue;
        }
        refs.push({
          source_library_id: sourceLibraryId,
          target_library_id: targetLibraryId,
        });
        allLibraryIds.push(sourceLibraryId, targetLibraryId);
      }
    }
    if (!state.dryRun && refs.length > 0) {
      const existing = await fetchExistingLibraryIds(
        deps,
        userId,
        allLibraryIds,
      );
      const filtered = refs.filter((row) => {
        if (
          existing.has(row.source_library_id) &&
          existing.has(row.target_library_id)
        ) {
          return true;
        }
        addWarningToState(state, {
          code: "REFERENCE_SKIPPED",
          message:
            "Skipping reference due to missing source or target library row",
          details: row,
        });
        return false;
      });
      if (filtered.length > 0) {
        const deduped = dedupeReferencePairs(filtered);
        const insertRows = deduped.map((row) => ({
          user_id: userId,
          source_library_id: row.source_library_id,
          target_library_id: row.target_library_id,
        }));
        const { error } = await deps.db
          .from("user_content_entity_references")
          .upsert(
            insertRows as TablesInsert<"user_content_entity_references">[],
            {
              onConflict: "source_library_id,target_library_id",
            },
          );
        if (error) throw error;
        state.migratedCounts.user_content_entity_references +=
          insertRows.length;
      }
    } else {
      state.migratedCounts.user_content_entity_references +=
        dedupeReferencePairs(refs).length;
    }
    state.cursors = {
      ...state.cursors,
      relationContent: page.nextPageToken ?? "__done__",
    };
    if (page.nextPageToken) {
      return;
    }
  }

  const relationThreadsCursor = state.cursors?.relationThreads ?? null;
  const threadsPage = await firestore.listCollectionDocsPage(
    `users/${state.legacyFirebaseUid}/aiChatThreads`,
    {
      pageSize,
      pageToken:
        relationThreadsCursor === "__start__" ? null : relationThreadsCursor,
    },
  );
  const refs: Array<{
    source_library_id: string;
    target_library_id: string;
  }> = [];
  const allLibraryIds: string[] = [];
  const threadsToMigrate = threadsPage.docs.filter((threadDoc) =>
    shouldIncludeDocByWindow(state, threadDoc),
  );
  const threadLookupEntries: LegacyLibraryLookup[] = [];
  for (const threadDoc of threadsToMigrate) {
    threadLookupEntries.push({
      legacyId: threadDoc.id,
      typeHint: "chatThread",
    });
    const threadData = threadDoc.data;
    const linkedLegacyContentId =
      normalizePotentialImageLegacyReferenceId(threadData.contentId) ||
      normalizePotentialImageLegacyReferenceId(threadData.content_id) ||
      null;
    if (linkedLegacyContentId) {
      threadLookupEntries.push({ legacyId: linkedLegacyContentId });
    }
  }
  const resolvedThreadLibraryIds = await resolveLibraryIdsForLegacyEntries(
    deps,
    userId,
    threadLookupEntries,
  );
  const resolveThreadLibraryId = (
    legacyId: string,
    typeHint?: string,
  ): string | null =>
    resolvedThreadLibraryIds.get(legacyLookupKey({ legacyId, typeHint })) ??
    resolvedThreadLibraryIds.get(legacyLookupKey({ legacyId })) ??
    null;

  for (const threadDoc of threadsToMigrate) {
    const threadData = threadDoc.data;
    const linkedLegacyContentId =
      normalizePotentialImageLegacyReferenceId(threadData.contentId) ||
      normalizePotentialImageLegacyReferenceId(threadData.content_id) ||
      null;
    if (!linkedLegacyContentId) continue;
    const sourceLibraryId = resolveThreadLibraryId(threadDoc.id, "chatThread");
    const targetLibraryId = resolveThreadLibraryId(linkedLegacyContentId);
    if (!sourceLibraryId || !targetLibraryId) {
      addWarningToState(state, {
        code: "REFERENCE_SKIPPED",
        message:
          "Skipping thread reference due to missing source or target library row",
        details: {
          threadLegacyId: threadDoc.id,
          linkedLegacyContentId,
        },
      });
      continue;
    }
    refs.push({
      source_library_id: sourceLibraryId,
      target_library_id: targetLibraryId,
    });
    allLibraryIds.push(sourceLibraryId, targetLibraryId);
  }
  if (!state.dryRun && refs.length > 0) {
    const existing = await fetchExistingLibraryIds(deps, userId, allLibraryIds);
    const filtered = refs.filter((row) => {
      if (
        existing.has(row.source_library_id) &&
        existing.has(row.target_library_id)
      ) {
        return true;
      }
      addWarningToState(state, {
        code: "REFERENCE_SKIPPED",
        message:
          "Skipping thread reference due to missing source or target library row",
        details: row,
      });
      return false;
    });
    if (filtered.length > 0) {
      const deduped = dedupeReferencePairs(filtered);
      const insertRows = deduped.map((row) => ({
        user_id: userId,
        source_library_id: row.source_library_id,
        target_library_id: row.target_library_id,
      }));
      const { error } = await deps.db
        .from("user_content_entity_references")
        .upsert(
          insertRows as TablesInsert<"user_content_entity_references">[],
          {
            onConflict: "source_library_id,target_library_id",
          },
        );
      if (error) throw error;
      state.migratedCounts.user_content_entity_references += insertRows.length;
    }
  } else {
    state.migratedCounts.user_content_entity_references +=
      dedupeReferencePairs(refs).length;
  }
  state.cursors = {
    ...state.cursors,
    relationThreads: threadsPage.nextPageToken,
  };
  if (!threadsPage.nextPageToken) {
    advancePhase(state, "entitlements");
  }
}
