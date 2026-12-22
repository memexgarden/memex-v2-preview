import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  PdfContentEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type { TrackedAnnotation } from "@embedpdf/react-pdf-viewer";
import type {
  PdfTextMarkupStyle,
  ViewerBackendRenderProps,
} from "../../../types";
import type { PdfViewerDocument } from "../resolve";
import type { EmbedPdfTextSelectionData } from "../embedpdf-annotations";

export type PdfDocumentRendererProps = ViewerBackendRenderProps<
  PdfContentEntity,
  PdfViewerDocument
>;

export type ActiveEmbedPdfTextSelection = {
  selectionId: string;
  documentId: string;
};

export type CachedEmbedPdfTextSelection = {
  documentId: string;
  data: EmbedPdfTextSelectionData;
};

export type PendingEmbedPdfImageSelection = {
  selectionId: string;
  documentId: string;
  annotation: PdfAnnotationObject;
  hasBeenSelected?: boolean;
};

export type PendingEmbedPdfTextMarkupRecolor = {
  selectorId: string;
  annotationIds: Set<string>;
};

export type PendingEmbedPdfAnnotationAppearancePatch = {
  color?: string;
  textMarkupStyle?: PdfTextMarkupStyle;
};

export type PendingEmbedPdfNativeTextSelectionAction = {
  selectionId: string;
  documentId: string;
  openEditor?: boolean;
  addToActiveEditor?: boolean;
  addToAi?: boolean;
  shiftKey?: boolean;
};

export type EmbedPdfAnnotationSelectionReader = {
  getSelectedAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>;
  getAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>;
  updateAnnotations(
    annotations: Array<{
      pageIndex: number;
      id: string;
      patch: Partial<PdfAnnotationObject>;
    }>,
  ): void;
  deleteAnnotations(
    annotations: Array<{
      pageIndex: number;
      id: string;
    }>,
    documentId?: string,
  ): void;
};

export type PersistedEmbedPdfSelector =
  ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity;

export type PdfRendererContext = PdfDocumentRendererProps["context"];

/** Renderer state that the Logic owns and an operation reads or writes later. */
export type PdfRendererRef<T> = { current: T };
