import {
  type AnnotationEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { getAnnotationReferenceContentIds } from "@app/common/features/core/utils/content/reference-content-ids";
import type { JSONContent } from "@tiptap/core";
import type {
  EmbedPdfAnnotationSelectionReader,
  PdfRendererContext,
} from "./pdf-renderer-types";
import { getSelectedMemexPdfSelectorIds } from "./embedpdf-selector-ids";

export function getEmbedPdfNotesForSelector(params: {
  selectorId: string;
  context: Pick<PdfRendererContext, "globalLogic">;
}): AnnotationEntity[] {
  const { contentEntities = {}, referencesByContentEntityId = {} } =
    params.context.globalLogic.state;

  return Object.values(contentEntities).filter(
    (entity): entity is AnnotationEntity =>
      entity?.type === "annotation" &&
      getAnnotationReferenceContentIds({
        annotationContent: entity.content,
        relatedContentIds: getContentEntityReferenceIds(
          referencesByContentEntityId[entity.id]?.contentEntityIds,
        ),
      }).includes(params.selectorId),
  );
}

export function isCurrentUserNote(params: {
  annotation: AnnotationEntity;
  context: Pick<PdfRendererContext, "globalLogic">;
}): boolean {
  const currentUserId = params.context.globalLogic.state.user?.id;
  return (
    params.annotation.user_id == null ||
    params.annotation.user_id === currentUserId
  );
}

export function getCurrentUserNotesForEmbedPdfSelector(params: {
  selectorId: string;
  context: Pick<PdfRendererContext, "globalLogic">;
}): AnnotationEntity[] {
  return getEmbedPdfNotesForSelector(params).filter((annotation) =>
    isCurrentUserNote({ annotation, context: params.context }),
  );
}

function doesEmbedPdfSelectorBelongToCurrentUserNote(params: {
  selectorId: string;
  context: Pick<PdfRendererContext, "globalLogic">;
}): boolean {
  return getCurrentUserNotesForEmbedPdfSelector(params).length > 0;
}

export function doSelectedEmbedPdfAnnotationsBelongToCurrentUserNotes(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  context: Pick<PdfRendererContext, "globalLogic">;
}): boolean {
  const contentEntities = params.context.globalLogic.state.contentEntities;
  const selectorIds = getSelectedMemexPdfSelectorIds({
    annotation: params.annotation,
    contentEntities,
  });

  return (
    selectorIds.length > 0 &&
    selectorIds.every((selectorId) =>
      doesEmbedPdfSelectorBelongToCurrentUserNote({
        selectorId,
        context: params.context,
      }),
    )
  );
}

const PDF_NOTE_REFERENCE_NODE_TYPES = new Set([
  "memex-reference",
  "memex-inline-reference",
  "memex-block-reference",
]);
const PDF_NOTE_REFERENCE_ATTR_KEYS = [
  "contentId",
  "content_id",
  "selectorId",
  "selector_id",
  "imageId",
  "image_id",
] as const;
const PDF_NOTE_STRUCTURAL_NODE_TYPES = new Set([
  "doc",
  "paragraph",
  "hardBreak",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
]);

export function doesEmbedPdfNoteOnlyContainSelectedSelectorReferences(params: {
  note: JSONContent;
  selectorIds: Set<string>;
}): boolean {
  let hasSelectedSelectorReference = false;

  const containsOnlySelectedSelectorReferences = (
    node: JSONContent,
  ): boolean => {
    if (PDF_NOTE_REFERENCE_NODE_TYPES.has(node.type ?? "")) {
      const attrs = node.attrs as Record<string, unknown> | undefined;
      const referenceIds = PDF_NOTE_REFERENCE_ATTR_KEYS.flatMap((key) => {
        const value = attrs?.[key];
        return typeof value === "string" ? [value] : [];
      });
      if (
        referenceIds.length === 0 ||
        !referenceIds.every((referenceId) =>
          params.selectorIds.has(referenceId),
        )
      ) {
        return false;
      }

      hasSelectedSelectorReference = true;
      return true;
    }

    if (node.type === "text") {
      return !node.text?.trim();
    }

    if (node.type && !PDF_NOTE_STRUCTURAL_NODE_TYPES.has(node.type)) {
      return false;
    }

    return node.content?.every(containsOnlySelectedSelectorReferences) ?? true;
  };

  return (
    containsOnlySelectedSelectorReferences(params.note) &&
    hasSelectedSelectorReference
  );
}

export function removeEmbedPdfSelectorReferencesFromNote(params: {
  note: JSONContent;
  selectorIds: Set<string>;
}): JSONContent {
  const removeReferences = (node: JSONContent): JSONContent | null => {
    const attrs = node.attrs as Record<string, unknown> | undefined;
    const isRemovedReference =
      PDF_NOTE_REFERENCE_NODE_TYPES.has(node.type ?? "") &&
      PDF_NOTE_REFERENCE_ATTR_KEYS.some(
        (key) =>
          typeof attrs?.[key] === "string" &&
          params.selectorIds.has(attrs[key]),
      );
    if (isRemovedReference) {
      return null;
    }

    if (!node.content) {
      return node;
    }

    return {
      ...node,
      content: node.content.flatMap((child) => {
        const updatedChild = removeReferences(child);
        return updatedChild ? [updatedChild] : [];
      }),
    };
  };

  return removeReferences(params.note) ?? { type: "doc", content: [] };
}
