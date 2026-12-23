import type { WrapperDeps } from "../_shared/wrapper.ts";
import { extractMemexReferenceContentIdsFromTiptapJSON } from "../../../common/src/features/core/utils/content/compile-annotation-with-references.ts";
import { rewriteProseMirrorReferenceIds } from "./annotation-reference-rewrite.ts";
import type { ContentPhaseRows } from "./content-phase-rows.ts";
import {
  mapContentIdDeterministic,
  mapLegacyImageIdDeterministic,
  mapLibraryIdByTypeDeterministic,
  mapLibraryIdDeterministic,
} from "./deterministic-ids.ts";
import { legacyLookupKey } from "./index-helpers";
import { normalizeAnnotationContentForMigration } from "./legacy-annotation-html.ts";
import {
  downloadLegacyImageAsset,
  inferImageMimeTypeFromBytes,
  normalizePotentialImageLegacyReferenceId,
} from "./legacy-images.ts";
import {
  resolveLibraryIdFromLegacyLookup,
  resolveLibraryIdsForLegacyEntries,
  selectorImageLegacyIdFromRaw,
  selectorTargetLegacyIdFromRaw,
  selectorTargetTypeHint,
  selectorTypeFromRaw,
} from "./legacy-library-lookup.ts";
import { addWarningToState } from "./migration-state.ts";
import { toIso } from "./time-window.ts";
import type { FirestoreDoc, MigrationState } from "./types.ts";
import {
  cleanObject,
  mapObjectKeysToSnake,
  serializeErrorForState,
} from "./value-normalization.ts";

export async function prepareAnnotationRawForMetadata(input: {
  deps: WrapperDeps;
  state: MigrationState;
  userId: string;
  raw: Record<string, unknown>;
  contentDoc: FirestoreDoc;
  legacyId: string;
  acc: ContentPhaseRows;
}): Promise<Record<string, unknown>> {
  const { deps, state, userId, raw, contentDoc, legacyId, acc } = input;
  const { contentRows, libraryRows, handledLegacyInlineImageIds } = acc;
  const normalizedAnnotationContent = normalizeAnnotationContentForMigration(
    raw.content,
    raw.comment,
  );
  const annotationReferenceIds = extractMemexReferenceContentIdsFromTiptapJSON(
    normalizedAnnotationContent.content,
  )
    .map((value) => normalizePotentialImageLegacyReferenceId(value))
    .filter((value): value is string => value != null);
  const resolvedAnnotationLibraryIds =
    annotationReferenceIds.length > 0
      ? await resolveLibraryIdsForLegacyEntries(
          deps,
          userId,
          annotationReferenceIds.map((legacyId) => ({
            legacyId,
          })),
        )
      : new Map<string, string>();

  for (const legacyImageId of normalizedAnnotationContent.legacyInlineImageIds) {
    if (handledLegacyInlineImageIds.has(legacyImageId)) {
      continue;
    }
    handledLegacyInlineImageIds.add(legacyImageId);

    const mappedImageId = await mapLegacyImageIdDeterministic(
      userId,
      legacyImageId,
    );
    const imageLibraryId =
      resolveLibraryIdFromLegacyLookup(resolvedAnnotationLibraryIds, {
        legacyId: legacyImageId,
        typeHint: "image",
      }) ?? mappedImageId;
    const storagePath = `images/${userId}/${mappedImageId}`;

    if (!state.dryRun) {
      try {
        const asset = await downloadLegacyImageAsset(legacyImageId);
        const detectedContentType =
          asset.contentType ?? inferImageMimeTypeFromBytes(asset.content);
        const contentType = detectedContentType ?? "image/png";
        if (!detectedContentType) {
          addWarningToState(state, {
            code: "ASSET_CONTENT_TYPE_FALLBACK",
            message: `Falling back to image/png for legacy inline image ${legacyImageId} because its content type could not be determined.`,
            details: { path: storagePath },
          });
        }

        await deps.storage.images.uploadImageAsset({
          storagePath,
          bytes: asset.content,
          contentType,
        });
      } catch (error) {
        throw new Error(
          `Failed to migrate legacy inline image ${legacyImageId}: ${serializeErrorForState(error)}`,
          { cause: error },
        );
      }
    }

    const createdAtIso = toIso(raw.createdAt, contentDoc.createTime);
    const updatedAtIso = toIso(raw.updatedAt, contentDoc.updateTime);
    contentRows.push({
      id: mappedImageId,
      type: "image",
      user_id: userId,
      external_id: legacyImageId,
      metadata: {
        type: "image",
        asset_id: mappedImageId,
        storage_path: storagePath,
        is_reference: true,
      },
      created_at: createdAtIso,
      updated_at: updatedAtIso,
    });
    libraryRows.push({
      id: imageLibraryId,
      user_id: userId,
      content_id: mappedImageId,
      created_at: createdAtIso,
    });
  }

  const hasLegacyAnnotationHtml =
    (typeof raw.content === "string" && raw.content.trim() !== "") ||
    (typeof raw.comment === "string" && raw.comment.trim() !== "");
  if (
    (!raw.content ||
      typeof raw.content !== "object" ||
      !Array.isArray((raw.content as Record<string, unknown>).content)) &&
    !hasLegacyAnnotationHtml
  ) {
    addWarningToState(state, {
      code: "ANNOTATION_CONTENT_DEFAULTED",
      message:
        "Annotation content was missing or invalid in source data; defaulted to an empty ProseMirror doc during migration.",
      details: { legacyId },
    });
  }
  return {
    ...raw,
    content: await rewriteProseMirrorReferenceIds({
      value: normalizedAnnotationContent.content,
      userId,
      resolveLibraryId: (legacyId) =>
        resolvedAnnotationLibraryIds.get(legacyLookupKey({ legacyId })) ?? null,
    }),
  };
}

export async function appendAnnotationSelectorRows(input: {
  deps: WrapperDeps;
  userId: string;
  raw: Record<string, unknown>;
  contentDoc: FirestoreDoc;
  acc: ContentPhaseRows;
}): Promise<void> {
  const { deps, userId, raw, contentDoc, acc } = input;
  const { contentRows, libraryRows } = acc;
  const selectorsRaw = raw.selectors;
  if (selectorsRaw && typeof selectorsRaw === "object") {
    const selectorEntries: Array<{
      selectorLegacyId: string;
      selectorObj: Record<string, unknown>;
      selectorType: string;
      targetLegacyId: string | null;
      imageLegacyId: string | null;
    }> = [];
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
      const targetLegacyId = selectorTargetLegacyIdFromRaw(selectorObj);
      const imageLegacyId = selectorImageLegacyIdFromRaw(selectorObj);
      selectorEntries.push({
        selectorLegacyId,
        selectorObj,
        selectorType,
        targetLegacyId,
        imageLegacyId,
      });
    }
    const selectorTargetLookupEntries = selectorEntries.flatMap((entry) => {
      if (!entry.targetLegacyId) {
        return [];
      }
      const typeHint = selectorTargetTypeHint(entry.selectorType);
      if (typeHint) {
        return [
          { legacyId: entry.targetLegacyId, typeHint },
          { legacyId: entry.targetLegacyId },
        ];
      }
      return [{ legacyId: entry.targetLegacyId }];
    });
    const selectorImageLookupEntries = selectorEntries.flatMap((entry) => {
      if (!entry.imageLegacyId) {
        return [];
      }
      return [
        {
          legacyId: entry.imageLegacyId,
          typeHint: "image" as const,
        },
        { legacyId: entry.imageLegacyId },
      ];
    });
    const resolvedSelectorTargetLibraryIds =
      selectorTargetLookupEntries.length > 0
        ? await resolveLibraryIdsForLegacyEntries(
            deps,
            userId,
            selectorTargetLookupEntries,
          )
        : new Map<string, string>();
    const resolvedSelectorImageLibraryIds =
      selectorImageLookupEntries.length > 0
        ? await resolveLibraryIdsForLegacyEntries(
            deps,
            userId,
            selectorImageLookupEntries,
          )
        : new Map<string, string>();
    for (const {
      selectorLegacyId,
      selectorObj,
      selectorType,
      targetLegacyId,
      imageLegacyId,
    } of selectorEntries) {
      const mappedData = mapObjectKeysToSnake(selectorObj) as Record<
        string,
        unknown
      >;
      const normalizedSelectorType =
        (typeof mappedData.selector_type === "string" &&
          mappedData.selector_type) ||
        selectorType;
      delete mappedData.selector_id;
      delete mappedData.id;
      delete mappedData.content_id;
      delete mappedData.target_id;
      delete mappedData.type;
      if (targetLegacyId) {
        const targetTypeHint = selectorTargetTypeHint(normalizedSelectorType);
        const resolvedTargetLibraryId =
          resolveLibraryIdFromLegacyLookup(resolvedSelectorTargetLibraryIds, {
            legacyId: targetLegacyId,
            typeHint: targetTypeHint,
          }) ??
          (await (targetTypeHint
            ? mapLibraryIdByTypeDeterministic(
                userId,
                targetLegacyId,
                targetTypeHint,
              )
            : mapLibraryIdDeterministic(userId, targetLegacyId)));
        mappedData.target_id = resolvedTargetLibraryId;
      }
      if (imageLegacyId) {
        const resolvedImageLibraryId =
          resolveLibraryIdFromLegacyLookup(resolvedSelectorImageLibraryIds, {
            legacyId: imageLegacyId,
            typeHint: "image",
          }) ??
          (await mapLibraryIdByTypeDeterministic(
            userId,
            imageLegacyId,
            "image",
          ));
        mappedData.image_id = resolvedImageLibraryId;
      }
      const selectorContentId = await mapContentIdDeterministic(
        userId,
        selectorLegacyId,
      );
      const selectorLibraryId = await mapLibraryIdByTypeDeterministic(
        userId,
        selectorLegacyId,
        "selector",
      );
      const createdAtIso = toIso(raw.createdAt, contentDoc.createTime);
      const updatedAtIso = toIso(raw.updatedAt, contentDoc.updateTime);
      contentRows.push({
        id: selectorContentId,
        type: "selector",
        user_id: userId,
        external_id: selectorLegacyId,
        created_at: createdAtIso,
        updated_at: updatedAtIso,
        metadata: cleanObject({
          selector_type: normalizedSelectorType,
          ...mappedData,
        }),
      });
      libraryRows.push({
        id: selectorLibraryId,
        user_id: userId,
        content_id: selectorContentId,
        created_at: createdAtIso,
      });
    }
  }
}
