import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import { resolveEntityFromCache } from "../logic";

type AnnotationHighlightNotePreviewContent = {
  highlightContent: JSONContent;
  noteContent: JSONContent;
};
const isAnnotationJsonNode = (value: unknown): value is JSONContent =>
  value != null && typeof value === "object";
const getAnnotationJsonChildren = (node: JSONContent): JSONContent[] =>
  Array.isArray(node.content) ? node.content.filter(isAnnotationJsonNode) : [];
const getTrimmedTextValue = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";
const isMeaningfulAnnotationJsonNode = (node: JSONContent): boolean => {
  if (getTrimmedTextValue(node.text).length > 0) {
    return true;
  }
  if (
    node.type === "memex-reference" ||
    node.type === "memex-block-reference" ||
    node.type === "image"
  ) {
    return true;
  }
  return getAnnotationJsonChildren(node).some(isMeaningfulAnnotationJsonNode);
};
const trimMeaningfulAnnotationBlocks = (
  blocks: JSONContent[],
): JSONContent[] => {
  const firstMeaningfulIndex = blocks.findIndex(isMeaningfulAnnotationJsonNode);
  if (firstMeaningfulIndex < 0) {
    return [];
  }
  let lastMeaningfulIndex = blocks.length - 1;
  while (
    lastMeaningfulIndex >= firstMeaningfulIndex &&
    !isMeaningfulAnnotationJsonNode(blocks[lastMeaningfulIndex])
  ) {
    lastMeaningfulIndex -= 1;
  }
  return blocks.slice(firstMeaningfulIndex, lastMeaningfulIndex + 1);
};
const isAnnotationReferenceNode = (node: JSONContent): boolean =>
  node.type === "memex-reference" || node.type === "memex-block-reference";
const isTextSelectorReference = ({
  referenceId,
  contentEntitiesById,
}: {
  referenceId: string;
  contentEntitiesById: Record<string, ContentEntity>;
}): boolean => {
  const referencedEntity = resolveEntityFromCache(
    contentEntitiesById,
    referenceId,
  );
  return (
    referencedEntity?.type === "selector" &&
    (referencedEntity.selector_type === "text_selector" ||
      referencedEntity.selector_type === "text_chunk")
  );
};
export const getAnnotationHighlightNotePreviewContent = ({
  annotationContent,
  contentEntitiesById,
  relatedContentIds,
}: {
  annotationContent: unknown;
  contentEntitiesById: Record<string, ContentEntity>;
  relatedContentIds?: string[];
}): AnnotationHighlightNotePreviewContent | null => {
  if (!isAnnotationJsonNode(annotationContent)) {
    return null;
  }
  const blocks = trimMeaningfulAnnotationBlocks(
    getAnnotationJsonChildren(annotationContent),
  );
  const [highlightBlock, ...noteBlocks] = blocks;
  if (!highlightBlock || noteBlocks.length === 0) {
    return null;
  }
  if (
    !isAnnotationReferenceNode(highlightBlock) ||
    !(relatedContentIds ?? []).some((referenceId) =>
      isTextSelectorReference({
        referenceId,
        contentEntitiesById,
      }),
    )
  ) {
    return null;
  }
  const trimmedNoteBlocks = trimMeaningfulAnnotationBlocks(noteBlocks);
  if (trimmedNoteBlocks.length === 0) {
    return null;
  }
  return {
    highlightContent: {
      type: "doc",
      content: [highlightBlock],
    },
    noteContent: {
      type: "doc",
      content: trimmedNoteBlocks,
    },
  };
};
