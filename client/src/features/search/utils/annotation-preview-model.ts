import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { resolveEntityFromCache } from "@/features/core/utils/content-entity";
import {
  collectAnnotationText,
  containsAnnotationReferenceNode,
  getAnnotationJsonChildren,
  getAnnotationReferenceNodeIds,
  isAnnotationJsonNode,
  stripAnnotationMediaNodes,
  stripAnnotationPlainTextNodes,
  trimMeaningfulAnnotationBlocks,
} from "./annotation-json-nodes";

type AnnotationPreviewBlockKind = "text" | "selector" | "mixed";
type AnnotationPreviewBlock = {
  kind: AnnotationPreviewBlockKind;
  content: JSONContent;
  plainText: string;
  isInternallyClamped: boolean;
};
type AnnotationPreviewBlockCandidate = {
  index: number;
  order: number;
  previewBlock: AnnotationPreviewBlock;
};
export type AnnotationPreviewModel = {
  visibleBlocks: AnnotationPreviewBlock[];
  hiddenBlockCount: number;
  hasInternallyClampedBlock: boolean;
  shouldUseAnnotationShrinkOverlay: boolean;
  profile: "plain-text" | "highlight-note" | "multi-block" | "with-reference";
};
const ANNOTATION_PREVIEW_VISIBLE_BLOCK_COUNT = 2;
const ANNOTATION_PREVIEW_COLLAPSED_LINES = 4;
const ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE = 62;
const collectAnnotationSelectorText = ({
  node,
  contentEntitiesById,
}: {
  node: JSONContent;
  contentEntitiesById: Record<string, ContentEntity>;
}): string => {
  const textParts: string[] = [];
  for (const referenceId of getAnnotationReferenceNodeIds(node)) {
    const referencedEntity = resolveEntityFromCache(
      contentEntitiesById,
      referenceId,
    );
    if (
      referencedEntity?.type === "selector" &&
      (referencedEntity.selector_type === "text_selector" ||
        referencedEntity.selector_type === "text_chunk" ||
        referencedEntity.selector_type === "image_description")
    ) {
      textParts.push(referencedEntity.quote);
    }
  }
  for (const child of getAnnotationJsonChildren(node)) {
    const childText = collectAnnotationSelectorText({
      node: child,
      contentEntitiesById,
    });
    if (childText.length > 0) {
      textParts.push(childText);
    }
  }
  return textParts.join(" ");
};
const estimateAnnotationPreviewLineCount = (text: string): number => {
  const normalizedText = text.trim();
  if (normalizedText.length === 0) {
    return 0;
  }
  return normalizedText.split(/\r?\n/).reduce((lineCount, line) => {
    return (
      lineCount +
      Math.max(
        1,
        Math.ceil(
          line.trim().length / ANNOTATION_PREVIEW_ESTIMATED_CHARS_PER_LINE,
        ),
      )
    );
  }, 0);
};
const getAnnotationPreviewBlockKind = ({
  block,
  contentEntitiesById,
}: {
  block: JSONContent;
  contentEntitiesById: Record<string, ContentEntity>;
}): AnnotationPreviewBlockKind => {
  const hasReference = containsAnnotationReferenceNode(block);
  const hasText = collectAnnotationText(block).trim().length > 0;
  if (hasReference && hasText) {
    return "mixed";
  }
  if (hasReference) {
    return "selector";
  }
  return "text";
};
const buildAnnotationPreviewBlock = ({
  block,
  contentEntitiesById,
  kind,
  plainText,
}: {
  block: JSONContent;
  contentEntitiesById: Record<string, ContentEntity>;
  kind?: AnnotationPreviewBlockKind;
  plainText?: string;
}): AnnotationPreviewBlock => {
  const selectorText = collectAnnotationSelectorText({
    node: block,
    contentEntitiesById,
  });
  const text = plainText ?? collectAnnotationText(block);
  const blockKind =
    kind ??
    getAnnotationPreviewBlockKind({
      block,
      contentEntitiesById,
    });
  const isInternallyClamped =
    estimateAnnotationPreviewLineCount(
      [selectorText, text].filter(Boolean).join("\n"),
    ) > ANNOTATION_PREVIEW_COLLAPSED_LINES;
  return {
    kind: blockKind,
    content: {
      type: "doc",
      content: [block],
    },
    plainText: text,
    isInternallyClamped,
  };
};
const buildAnnotationPreviewBlockCandidates = ({
  block,
  index,
  contentEntitiesById,
}: {
  block: JSONContent;
  index: number;
  contentEntitiesById: Record<string, ContentEntity>;
}): AnnotationPreviewBlockCandidate[] => {
  const kind = getAnnotationPreviewBlockKind({
    block,
    contentEntitiesById,
  });
  const plainText = collectAnnotationText(block);
  if (kind === "text") {
    return plainText.trim().length > 0
      ? [
          {
            index,
            order: 0,
            previewBlock: buildAnnotationPreviewBlock({
              block,
              contentEntitiesById,
              kind: "text",
              plainText,
            }),
          },
        ]
      : [];
  }
  if (kind === "selector") {
    return [
      {
        index,
        order: 0,
        previewBlock: buildAnnotationPreviewBlock({
          block,
          contentEntitiesById,
          kind: "selector",
          plainText: "",
        }),
      },
    ];
  }
  const candidates: AnnotationPreviewBlockCandidate[] = [];
  const referenceOnlyBlock = stripAnnotationPlainTextNodes(block);
  if (referenceOnlyBlock != null) {
    candidates.push({
      index,
      order: 0,
      previewBlock: buildAnnotationPreviewBlock({
        block: referenceOnlyBlock,
        contentEntitiesById,
        kind: "selector",
        plainText: "",
      }),
    });
  }
  const textOnlyBlock = stripAnnotationMediaNodes(block);
  if (textOnlyBlock != null && plainText.trim().length > 0) {
    candidates.push({
      index,
      order: 1,
      previewBlock: buildAnnotationPreviewBlock({
        block: textOnlyBlock,
        contentEntitiesById,
        kind: "text",
        plainText,
      }),
    });
  }
  return candidates;
};
const selectVisibleAnnotationPreviewBlockCandidates = (
  previewBlockCandidates: AnnotationPreviewBlockCandidate[],
): AnnotationPreviewBlockCandidate[] => {
  const firstTextCandidateIndex = previewBlockCandidates.findIndex(
    ({ previewBlock }) => previewBlock.kind === "text",
  );
  if (firstTextCandidateIndex < 0) {
    return previewBlockCandidates.slice(
      0,
      ANNOTATION_PREVIEW_VISIBLE_BLOCK_COUNT,
    );
  }
  const leadingReferenceCandidates = previewBlockCandidates
    .slice(0, firstTextCandidateIndex)
    .filter(
      ({ previewBlock }) =>
        previewBlock.kind === "selector" || previewBlock.kind === "mixed",
    );
  return [
    ...leadingReferenceCandidates,
    previewBlockCandidates[firstTextCandidateIndex],
  ];
};
export const getAnnotationPreviewModel = ({
  annotationContent,
  contentEntitiesById,
}: {
  annotationContent: unknown;
  contentEntitiesById: Record<string, ContentEntity>;
}): AnnotationPreviewModel | null => {
  if (!isAnnotationJsonNode(annotationContent)) {
    return null;
  }
  const meaningfulBlocks = trimMeaningfulAnnotationBlocks(
    getAnnotationJsonChildren(annotationContent),
  );
  if (meaningfulBlocks.length === 0) {
    return null;
  }
  const textOnlyBlocks = meaningfulBlocks
    .map((block) => ({
      block,
      kind: getAnnotationPreviewBlockKind({
        block,
        contentEntitiesById,
      }),
      plainText: collectAnnotationText(block),
    }))
    .filter(({ plainText }) => plainText.trim().length > 0);
  const shouldRenderAsSingleTextPreview =
    textOnlyBlocks.length === meaningfulBlocks.length &&
    textOnlyBlocks.every(({ kind }) => kind === "text");
  if (shouldRenderAsSingleTextPreview && textOnlyBlocks.length > 0) {
    const plainText = textOnlyBlocks
      .map(({ plainText }) => plainText.trim())
      .join("\n\n");
    const previewBlock = buildAnnotationPreviewBlock({
      block: textOnlyBlocks[0].block,
      contentEntitiesById,
      kind: "text",
      plainText,
    });
    return {
      visibleBlocks: [previewBlock],
      hiddenBlockCount: 0,
      hasInternallyClampedBlock: previewBlock.isInternallyClamped,
      shouldUseAnnotationShrinkOverlay: previewBlock.isInternallyClamped,
      profile: "plain-text",
    };
  }
  const previewBlockCandidates = meaningfulBlocks.flatMap((block, index) =>
    buildAnnotationPreviewBlockCandidates({
      block,
      index,
      contentEntitiesById,
    }),
  );
  const selectedPreviewBlockCandidates =
    selectVisibleAnnotationPreviewBlockCandidates(previewBlockCandidates);
  const hiddenBlockCount = Math.max(
    0,
    previewBlockCandidates.length - selectedPreviewBlockCandidates.length,
  );
  const visibleBlocks = selectedPreviewBlockCandidates.map(
    ({ previewBlock }) => previewBlock,
  );
  const hasInternallyClampedBlock = visibleBlocks.some(
    (block) => block.isInternallyClamped,
  );
  const [firstBlock, secondBlock] = visibleBlocks;
  const profile =
    visibleBlocks.length === 1 && firstBlock?.kind === "text"
      ? "plain-text"
      : hiddenBlockCount > 0
        ? "multi-block"
        : firstBlock?.kind === "selector" && secondBlock?.kind === "text"
          ? "highlight-note"
          : "with-reference";
  return {
    visibleBlocks,
    hiddenBlockCount,
    hasInternallyClampedBlock,
    shouldUseAnnotationShrinkOverlay:
      hiddenBlockCount > 0 || hasInternallyClampedBlock,
    profile,
  };
};
