import type { PdfAnnotationObject, Rect } from "@embedpdf/models";
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { EmbedPdfTextSelectionData } from "../embedpdf-annotations";
import type {
  CachedEmbedPdfTextSelection,
  PendingEmbedPdfNativeTextSelectionAction,
} from "./pdf-renderer-types";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";

export function getAnnotationTextMarkupRects(
  annotation: PdfAnnotationObject,
): Rect[] {
  return "segmentRects" in annotation &&
    Array.isArray(annotation.segmentRects) &&
    annotation.segmentRects.length > 0
    ? annotation.segmentRects
    : [annotation.rect];
}

function pdfRectsIntersect(a: Rect, b: Rect): boolean {
  const aLeft = a.origin.x;
  const aRight = a.origin.x + a.size.width;
  const aTop = a.origin.y;
  const aBottom = a.origin.y + a.size.height;
  const bLeft = b.origin.x;
  const bRight = b.origin.x + b.size.width;
  const bTop = b.origin.y;
  const bBottom = b.origin.y + b.size.height;

  return aLeft < bRight && aRight > bLeft && aTop < bBottom && aBottom > bTop;
}

export function doesEmbedPdfTextSelectionMatchAnnotation(params: {
  data: Pick<EmbedPdfTextSelectionData, "formattedSelection">;
  annotation: PdfAnnotationObject;
}): boolean {
  const annotationRects = getAnnotationTextMarkupRects(params.annotation);
  return params.data.formattedSelection.some(
    (selection) =>
      selection.pageIndex === params.annotation.pageIndex &&
      selection.segmentRects.some((selectionRect) =>
        annotationRects.some((annotationRect) =>
          pdfRectsIntersect(selectionRect, annotationRect),
        ),
      ),
  );
}

export function getNativePdfTextSelectionFollowUp(params: {
  selector:
    TextSelectorEntity | ImageSelectorEntity | DrawingSelectorEntity | null;
  annotation: PdfAnnotationObject;
  documentId: string;
  pendingAction: PendingEmbedPdfNativeTextSelectionAction | null;
  cachedSelection: CachedEmbedPdfTextSelection | null;
}): {
  shouldSelectAnnotation: boolean;
  shouldResetActiveTool: boolean;
  shouldClearPendingAction: boolean;
  followUp: "reference" | null;
} {
  if (!params.selector) {
    return {
      shouldSelectAnnotation: false,
      shouldResetActiveTool: false,
      shouldClearPendingAction: false,
      followUp: null,
    };
  }

  const isReferenceFollowUpRequested =
    !!params.pendingAction?.openEditor ||
    !!params.pendingAction?.addToActiveEditor ||
    !!params.pendingAction?.addToAi;
  const isPendingReferenceActionForDocument =
    !!params.pendingAction &&
    params.pendingAction.documentId === params.documentId &&
    params.selector.selector_type === "text_selector" &&
    isTextMarkupAnnotation(params.annotation) &&
    isReferenceFollowUpRequested;
  const shouldOpenPendingAction =
    !!params.pendingAction &&
    params.pendingAction.documentId === params.documentId &&
    params.selector.selector_type === "text_selector" &&
    isTextMarkupAnnotation(params.annotation) &&
    (isPendingReferenceActionForDocument ||
      doesEmbedPdfTextSelectionMatchAnnotation({
        data: params.cachedSelection?.data ?? {
          formattedSelection: [],
        },
        annotation: params.annotation,
      }));

  if (!shouldOpenPendingAction) {
    return {
      shouldSelectAnnotation: true,
      shouldResetActiveTool: false,
      shouldClearPendingAction: false,
      followUp: null,
    };
  }

  const pendingAction = params.pendingAction!;

  return {
    shouldSelectAnnotation: true,
    shouldResetActiveTool: true,
    shouldClearPendingAction: true,
    followUp: isReferenceFollowUpRequested ? "reference" : null,
  };
}
