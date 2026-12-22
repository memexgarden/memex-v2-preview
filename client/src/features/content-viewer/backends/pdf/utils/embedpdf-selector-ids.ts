import type { PdfAnnotationObject } from "@embedpdf/models";
import { isUuidString } from "@app/common/features/page-interactions/id-policy";
import { generateUUID } from "@app/common/utils/generate-uuid";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { EmbedPdfAnnotationSelectionReader } from "./pdf-renderer-types";

export function getAnnotationMemexSelectorId(
  annotation: PdfAnnotationObject,
): string | null {
  const custom =
    annotation.custom != null && typeof annotation.custom === "object"
      ? (annotation.custom as { memexSelectorId?: unknown })
      : null;
  return typeof custom?.memexSelectorId === "string"
    ? custom.memexSelectorId
    : null;
}

export function getTextMarkupSelectorIdFromAnnotationId(
  annotationId: string,
): string | null {
  const match = /^(.*):(\d+):(\d+)$/.exec(annotationId);
  return match != null ? match[1] : null;
}

export function getPdfAnnotationSelectorId(
  annotation: PdfAnnotationObject,
): string {
  return getAnnotationMemexSelectorId(annotation) ?? annotation.id;
}

export function getPdfAnnotationSelectorIdForPersistence(
  annotation: PdfAnnotationObject,
): string {
  const memexSelectorId = getAnnotationMemexSelectorId(annotation);
  if (memexSelectorId) {
    return memexSelectorId;
  }

  if (isUuidString(annotation.id)) {
    return annotation.id;
  }

  return generateUUID();
}

export function getDirectEmbedPdfSelectorIdCandidates(
  annotation: PdfAnnotationObject,
): string[] {
  const candidateIds: string[] = [];
  if (typeof annotation.id === "string" && annotation.id.length > 0) {
    candidateIds.push(annotation.id);
  }

  const memexSelectorId = getAnnotationMemexSelectorId(annotation);
  if (memexSelectorId && !candidateIds.includes(memexSelectorId)) {
    candidateIds.push(memexSelectorId);
  }

  const legacySelectorId = getTextMarkupSelectorIdFromAnnotationId(
    annotation.id,
  );
  if (legacySelectorId && !candidateIds.includes(legacySelectorId)) {
    candidateIds.push(legacySelectorId);
  }

  return candidateIds;
}

export function getMemexPdfSelectorTarget(params: {
  annotation: PdfAnnotationObject;
  contentEntities: Record<string, ContentEntity | undefined>;
}): { selectorId: string; annotation: PdfAnnotationObject } | null {
  const selectorId = getPdfAnnotationSelectorId(params.annotation);
  const entity = params.contentEntities[selectorId];
  if (entity?.type === "selector") {
    return {
      selectorId,
      annotation: params.annotation,
    };
  }

  const memexSelectorId = getAnnotationMemexSelectorId(params.annotation);
  if (memexSelectorId) {
    return {
      selectorId: memexSelectorId,
      annotation: params.annotation,
    };
  }

  const parsedSelectorId = getTextMarkupSelectorIdFromAnnotationId(selectorId);
  const parsedSelector = parsedSelectorId
    ? params.contentEntities[parsedSelectorId]
    : undefined;

  if (!parsedSelectorId || parsedSelector?.type !== "selector") {
    return null;
  }

  return {
    selectorId: parsedSelectorId,
    annotation: params.annotation,
  };
}

export function getSelectedMemexPdfSelectorTargets(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  contentEntities: Record<string, ContentEntity | undefined>;
}): Array<{ selectorId: string; annotation: PdfAnnotationObject }> {
  return params.annotation
    .getSelectedAnnotations()
    .flatMap((selectedAnnotation) => {
      const target = getMemexPdfSelectorTarget({
        annotation: selectedAnnotation.object,
        contentEntities: params.contentEntities,
      });

      return target ? [target] : [];
    });
}

export function getSelectedMemexPdfSelectorIds(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  contentEntities: Record<string, ContentEntity | undefined>;
}): string[] {
  const selectedSelectorIds = getSelectedMemexPdfSelectorTargets(params).map(
    (target) => target.selectorId,
  );

  return [...new Set(selectedSelectorIds)];
}
