import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import type { HighlightElement } from "@/features/annotations/types";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import {
  buildEmbedPdfAnnotationSyncPatch,
  type EmbedPdfHighlightAnnotationDraft,
} from "./embedpdf-annotation-appearance";
import {
  buildEmbedPdfAnnotationsFromMemexSelector,
  buildEmbedPdfHighlightAnnotationsFromMemexSelector,
} from "./embedpdf-annotations";
import type {
  ViewerAnnotationIntegration,
  ViewerRenderSelectorResult,
} from "@/features/core/utils/viewer-annotation-integration";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";

type EmbedPdfAnnotationCreator = {
  forDocument(documentId: string): {
    getAnnotationById(id: string): unknown;
    createAnnotation(
      pageIndex: number,
      annotation: EmbedPdfHighlightAnnotationDraft,
    ): void;
    updateAnnotations(
      annotations: Array<{
        pageIndex: number;
        id: string;
        patch: Partial<PdfAnnotationObject>;
      }>,
    ): void;
  };
};

function getEmbedPdfTrackedAnnotationObject(
  trackedAnnotation: unknown,
): PdfAnnotationObject | null {
  if (
    trackedAnnotation != null &&
    typeof trackedAnnotation === "object" &&
    "object" in trackedAnnotation &&
    trackedAnnotation.object != null
  ) {
    return trackedAnnotation.object as PdfAnnotationObject;
  }

  return null;
}

function isEmbedPdfTrackedAnnotationDeleted(
  trackedAnnotation: unknown,
): boolean {
  return (
    trackedAnnotation != null &&
    typeof trackedAnnotation === "object" &&
    "commitState" in trackedAnnotation &&
    trackedAnnotation.commitState === "deleted"
  );
}

export function pushEmbedPdfHighlightAnnotations(params: {
  annotation: EmbedPdfAnnotationCreator;
  documentId: string;
  annotations: EmbedPdfHighlightAnnotationDraft[];
  isAnnotationReady: boolean;
}): boolean {
  const annotationScope = params.annotation.forDocument(params.documentId);
  if (params.annotations.length === 0 || !params.isAnnotationReady) {
    return false;
  }

  const missingAnnotations: EmbedPdfHighlightAnnotationDraft[] = [];
  const annotationUpdates: Array<{
    pageIndex: number;
    id: string;
    patch: Partial<PdfAnnotationObject>;
  }> = [];

  for (const annotation of params.annotations) {
    const trackedAnnotation = annotationScope.getAnnotationById(annotation.id);
    if (isEmbedPdfTrackedAnnotationDeleted(trackedAnnotation)) {
      missingAnnotations.push(annotation);
      continue;
    }
    const existingAnnotation =
      getEmbedPdfTrackedAnnotationObject(trackedAnnotation);

    if (!existingAnnotation) {
      missingAnnotations.push(annotation);
      continue;
    }

    const patch = buildEmbedPdfAnnotationSyncPatch({
      current: existingAnnotation,
      target: annotation,
    });
    if (Object.keys(patch).length === 0) {
      continue;
    }

    annotationUpdates.push({
      pageIndex: annotation.pageIndex,
      id: annotation.id,
      patch,
    });
  }

  for (const annotation of missingAnnotations) {
    annotationScope.createAnnotation(annotation.pageIndex, annotation);
  }
  if (annotationUpdates.length > 0) {
    annotationScope.updateAnnotations(annotationUpdates);
  }

  return params.annotations.every(
    (annotation) => annotationScope.getAnnotationById(annotation.id) != null,
  );
}

function createEmbedPdfNativeHighlightAnnotations(params: {
  annotation: AnnotationCapability;
  documentId: string;
  annotations: ReturnType<
    typeof buildEmbedPdfHighlightAnnotationsFromMemexSelector
  >;
}): boolean {
  const annotationScope = params.annotation.forDocument(params.documentId);
  if (params.annotations.length === 0) {
    return false;
  }

  for (const annotation of params.annotations) {
    if (annotationScope.getAnnotationById(annotation.id)) {
      continue;
    }
    annotationScope.createAnnotation(annotation.pageIndex, annotation);
  }

  return params.annotations.every(
    (annotation) => annotationScope.getAnnotationById(annotation.id) != null,
  );
}

function createEmbedPdfHighlightSentinel(selectorId: string): HighlightElement {
  const sentinel = document.createElement(
    "memex-embedpdf-highlight",
  ) as HighlightElement;
  sentinel.dataset.contentId = selectorId;
  return sentinel;
}

export async function renderEmbedPdfSelector(params: {
  registry: PluginRegistry | null;
  selector: SelectorEntity;
  colorValue: string;
  isAnnotationReady: (documentId: string) => boolean;
}): Promise<ViewerRenderSelectorResult> {
  if (
    params.selector.selector_type !== "text_selector" &&
    params.selector.selector_type !== "image" &&
    params.selector.selector_type !== "drawing"
  ) {
    return { status: "not-applicable" };
  }

  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    params.registry,
    "document-manager",
  );
  const documentId = getEmbedPdfActiveDocumentId({
    documentManager,
  });
  if (!annotation || !documentId) {
    return { status: "pending" };
  }

  const annotations = buildEmbedPdfAnnotationsFromMemexSelector({
    selector: params.selector,
    colorValue: params.colorValue,
  });

  const didRender = pushEmbedPdfHighlightAnnotations({
    annotation,
    documentId,
    annotations,
    isAnnotationReady: params.isAnnotationReady(documentId),
  });

  return didRender
    ? {
        status: "rendered",
        highlights: [createEmbedPdfHighlightSentinel(params.selector.id)],
      }
    : { status: "pending" };
}

export function createEmbedPdfViewerAnnotationIntegration(params: {
  getRegistry: () => PluginRegistry | null;
  isAnnotationReady: (documentId: string) => boolean;
}): ViewerAnnotationIntegration {
  return {
    viewerKey: "embedpdf",
    anchor: async () => {
      throw new Error("EmbedPDF selector rendering is annotation-based");
    },
    describe: async () => [],
    renderSelector: ({ selector }) => {
      // A chat citation has no position in the PDF; the reader finds
      // and highlights it when it is opened (scrollEmbedPdfToTextChunk).
      // The page has no DOM text to anchor it in.
      if (selector.selector_type === "text_chunk") {
        return { status: "pending" };
      }
      if (
        selector.selector_type !== "text_selector" &&
        selector.selector_type !== "image" &&
        selector.selector_type !== "drawing"
      ) {
        return { status: "not-applicable" };
      }

      return renderEmbedPdfSelector({
        registry: params.getRegistry(),
        selector,
        colorValue: selector.colorValue,
        isAnnotationReady: params.isAnnotationReady,
      });
    },
  };
}
