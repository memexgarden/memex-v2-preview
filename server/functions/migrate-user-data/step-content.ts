import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  appendAnnotationSelectorRows,
  prepareAnnotationRawForMetadata,
} from "./content-annotation-rows.ts";
import {
  normalizeContentMetadata,
  normalizeContentSourceMetadata,
} from "./content-metadata.ts";
import {
  persistContentEntityRows,
  persistLibraryRows,
  persistTagRelationRows,
} from "./content-persistence.ts";
import { createContentPhaseRows } from "./content-phase-rows.ts";
import {
  mapContentIdByTypeDeterministic,
  mapLibraryIdByTypeDeterministic,
  mapTagIdDeterministic,
} from "./deterministic-ids.ts";
import { fetchExistingLibraryByContentId } from "./existing-rows.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import { parseLegacyImageIdentifier } from "./legacy-images.ts";
import { EXTERNAL_CONTENT_TYPES } from "./migration-constants.ts";
import { advancePhase } from "./migration-state.ts";
import { shouldIncludeDocByWindow, toIso } from "./time-window.ts";
import type { FirestoreDoc, MigrationState } from "./types.ts";
import {
  cleanObject,
  normalizeContentType,
  normalizeLegacyIdForType,
} from "./value-normalization.ts";
import { mergeYoutubeSharedTranscripts } from "./youtube-transcript-metadata.ts";

type ContentPass = "annotation" | "non-annotation-non-image" | "image";

function fetchContentPage(input: {
  firestore: FirestoreClientLike;
  state: MigrationState;
  contentPass: ContentPass;
  pageToken: string | null;
  pageSize: number;
}): Promise<{ docs: FirestoreDoc[]; nextPageToken: string | null }> {
  const { firestore, state, contentPass, pageToken, pageSize } = input;
  const contentCollectionPath = `users/${state.legacyFirebaseUid}/contentEntities`;
  const parsedSinceMs =
    state.mode === "delta" && state.since
      ? Date.parse(state.since)
      : Number.NaN;
  const parsedCutoffMs =
    state.mode === "delta" && state.cutoffAt
      ? Date.parse(state.cutoffAt)
      : Number.NaN;
  const sinceMs = Number.isFinite(parsedSinceMs) ? parsedSinceMs : null;
  const cutoffMs = Number.isFinite(parsedCutoffMs) ? parsedCutoffMs : null;
  const shouldUseTimeWindowPaging =
    state.mode === "delta" && (sinceMs != null || cutoffMs != null);

  return shouldUseTimeWindowPaging
    ? firestore.listCollectionDocsPageByTimeWindow(contentCollectionPath, {
        pageSize,
        pageToken,
        sinceMs,
        cutoffMs,
        timestampField: contentPass === "image" ? "createdAt" : "updatedAt",
      })
    : firestore.listCollectionDocsPage(contentCollectionPath, {
        pageSize,
        pageToken,
      });
}

function selectContentDocsForPass(input: {
  state: MigrationState;
  page: { docs: FirestoreDoc[] };
  contentPass: ContentPass;
}): FirestoreDoc[] {
  const { state, page, contentPass } = input;
  const docsToMigrate = page.docs.filter((contentDoc) =>
    shouldIncludeDocByWindow(state, contentDoc),
  );
  const targetContentEntityId = state.targetContentEntityId?.trim();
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
  const docsForCurrentPass = filteredDocsToMigrate.filter((contentDoc) => {
    const type = normalizeContentType(contentDoc.data.type);
    if (contentPass === "image") {
      return type === "image";
    }
    if (contentPass === "non-annotation-non-image") {
      return type !== "annotation" && type !== "image";
    }
    return type === "annotation";
  });
  return docsForCurrentPass;
}

function advanceContentCursors(input: {
  state: MigrationState;
  page: { nextPageToken: string | null };
  contentPass: ContentPass;
}): void {
  const { state, page, contentPass } = input;
  if (contentPass === "image") {
    if (page.nextPageToken) {
      state.cursors = {
        ...state.cursors,
        content: page.nextPageToken,
        contentImage: page.nextPageToken,
        contentPass: "image",
      };
      return;
    }

    state.cursors = {
      ...state.cursors,
      content: null,
      contentImage: null,
      contentNonAnnotation: null,
      contentAnnotation: null,
      contentPass: "non-annotation-non-image",
    };
    return;
  }

  if (contentPass === "non-annotation-non-image") {
    if (page.nextPageToken) {
      state.cursors = {
        ...state.cursors,
        content: page.nextPageToken,
        contentNonAnnotation: page.nextPageToken,
        contentPass: "non-annotation-non-image",
      };
      return;
    }

    // Ensure annotations are always migrated last within content phase.
    state.cursors = {
      ...state.cursors,
      content: null,
      contentImage: null,
      contentNonAnnotation: null,
      contentAnnotation: null,
      contentPass: "annotation",
    };
    return;
  }

  state.cursors = {
    ...state.cursors,
    content: page.nextPageToken,
    contentAnnotation: page.nextPageToken,
    contentPass: "annotation",
  };
  if (!page.nextPageToken) {
    advancePhase(state, "threads");
  }
}

export async function stepContentPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const rawContentPass = (state.cursors?.contentPass ?? "") as string;
  const contentPass =
    rawContentPass === "annotation"
      ? "annotation"
      : rawContentPass === "non-annotation-non-image" ||
          rawContentPass === "non-annotation"
        ? "non-annotation-non-image"
        : "image";
  const pageToken =
    contentPass === "annotation"
      ? (state.cursors?.contentAnnotation ?? null)
      : contentPass === "non-annotation-non-image"
        ? (state.cursors?.contentNonAnnotation ??
          state.cursors?.content ??
          null)
        : (state.cursors?.contentImage ?? state.cursors?.content ?? null);

  const page = await fetchContentPage({
    firestore,
    state,
    contentPass,
    pageToken,
    pageSize,
  });
  const acc = createContentPhaseRows();
  const {
    contentRows,
    libraryRows,
    relationRows,
    tagIdsForValidation,
    handledLegacyInlineImageIds,
  } = acc;
  const docsForCurrentPass = selectContentDocsForPass({
    state,
    page,
    contentPass,
  });
  const imageContentIds = await Promise.all(
    docsForCurrentPass
      .filter(
        (contentDoc) => normalizeContentType(contentDoc.data.type) === "image",
      )
      .map((contentDoc) =>
        mapContentIdByTypeDeterministic(
          userId,
          normalizeLegacyIdForType(contentDoc.id, "image"),
          "image",
        ),
      ),
  );
  const existingImageLibraryByContentId = state.dryRun
    ? new Map<string, string>()
    : await fetchExistingLibraryByContentId(deps, userId, imageContentIds);

  for (const contentDoc of docsForCurrentPass) {
    const raw = contentDoc.data;
    const type = normalizeContentType(raw.type);
    const rawLegacyId = contentDoc.id;
    const legacyId = normalizeLegacyIdForType(rawLegacyId, type);
    const newContentId = await mapContentIdByTypeDeterministic(
      userId,
      legacyId,
      type,
    );
    const deterministicLibraryId = await mapLibraryIdByTypeDeterministic(
      userId,
      legacyId,
      type,
    );
    const newLibraryId =
      (type === "image"
        ? existingImageLibraryByContentId.get(newContentId)
        : null) ?? deterministicLibraryId;

    const rawForMetadata =
      type === "annotation"
        ? await prepareAnnotationRawForMetadata({
            deps,
            state,
            userId,
            raw,
            contentDoc,
            legacyId,
            acc,
          })
        : raw;
    const metadata = normalizeContentMetadata(rawForMetadata);
    const sourceDoc = await firestore.getDocument(
      `users/${state.legacyFirebaseUid}/contentSourceEntities/${rawLegacyId}`,
    );
    const sourceMetadata =
      sourceDoc && shouldIncludeDocByWindow(state, sourceDoc)
        ? normalizeContentSourceMetadata(sourceDoc.data)
        : {};
    const mergedMetadata: Record<string, unknown> = {
      ...(metadata as Record<string, unknown>),
      ...sourceMetadata,
    };

    if (type === "youtube") {
      await mergeYoutubeSharedTranscripts({
        firestore,
        state,
        legacyId,
        mergedMetadata,
      });
    }

    contentRows.push({
      id: newContentId,
      type,
      user_id: EXTERNAL_CONTENT_TYPES.has(type) ? null : userId,
      external_id: legacyId,
      created_at: toIso(raw.createdAt, contentDoc.createTime),
      updated_at: toIso(raw.updatedAt, contentDoc.updateTime),
      metadata: cleanObject(mergedMetadata),
    });
    libraryRows.push({
      id: newLibraryId,
      user_id: userId,
      content_id: newContentId,
      created_at: toIso(raw.createdAt, contentDoc.createTime),
    });
    const rawTagIds =
      (Array.isArray(raw.tagIds) && raw.tagIds) ||
      (Array.isArray(raw.tag_ids) && raw.tag_ids) ||
      [];
    for (const legacyTagId of rawTagIds) {
      if (typeof legacyTagId !== "string") continue;
      const tagId = await mapTagIdDeterministic(userId, legacyTagId);
      relationRows.push({
        user_library_id: newLibraryId,
        tag_id: tagId,
      });
      tagIdsForValidation.push(tagId);
    }

    if (type === "annotation") {
      await appendAnnotationSelectorRows({
        deps,
        userId,
        raw,
        contentDoc,
        acc,
      });
    }
  }

  const persistedContentCount = await persistContentEntityRows({
    deps,
    state,
    contentRows,
  });
  await persistLibraryRows({ deps, state, libraryRows });
  await persistTagRelationRows({
    deps,
    state,
    userId,
    relationRows,
    tagIdsForValidation,
  });

  state.firestoreCounts.assets += handledLegacyInlineImageIds.size;
  state.migratedCounts.assets += handledLegacyInlineImageIds.size;
  state.firestoreCounts.contentEntities += docsForCurrentPass.length;
  state.migratedCounts.content_entities += persistedContentCount;
  state.migratedCounts.user_content_entities += libraryRows.length;
  advanceContentCursors({ state, page, contentPass });
}
