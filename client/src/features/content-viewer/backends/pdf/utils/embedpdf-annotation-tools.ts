import type {
  AnnotationCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import { PdfAnnotationBorderStyle } from "@embedpdf/models";
import type { PdfToolbarTool } from "../../../types";
import type { PdfDocumentRendererProps } from "./pdf-renderer-types";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import { PDF_TRANSPARENT_ANNOTATION_FILL } from "./embedpdf-annotation-appearance";

export const PDF_ANNOTATION_TOOL_IDS = [
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
  "ink",
  "inkHighlighter",
  "textComment",
  "freeText",
];
export const PDF_SHAPE_TOOL_IDS = [
  "square",
  "circle",
  "line",
  "lineArrow",
  "polyline",
  "polygon",
];
const PDF_COLORABLE_TOOL_IDS = [
  ...PDF_ANNOTATION_TOOL_IDS,
  ...PDF_SHAPE_TOOL_IDS,
];
const PDF_INSERT_TOOL_IDS = new Set([
  "insertText",
  "replaceText",
  "freeTextCallout",
  "stamp",
  "link",
]);
const PDF_IMAGE_SELECTION_STROKE_WIDTH = 4;
const PDF_IMAGE_SELECTION_OPACITY = 0.5;

export function getAnnotationToolbarTool(params: {
  annotation: AnnotationCapability | null;
  documentId: string;
  toolId: string;
}): PdfToolbarTool | null {
  const state = params.annotation?.forDocument(params.documentId).getState();
  const tool = params.annotation
    ?.getTools()
    .find((candidate) => candidate.id === params.toolId);
  if (!tool || PDF_INSERT_TOOL_IDS.has(tool.id)) {
    return null;
  }

  return {
    id: tool.id,
    label: tool.name,
    active: state?.activeToolId === tool.id,
    disabled:
      params.annotation?.forDocument(params.documentId).isToolLocked(tool.id) ??
      false,
  };
}

export function getEmbedPdfAnnotationToolId(
  mode: PdfDocumentRendererProps["pdfAnnotationEditorMode"],
): string | null {
  if (mode === "ink") {
    return "ink";
  }
  if (mode === "stamp") {
    return "stamp";
  }
  return null;
}

export function applyEmbedPdfAnnotationEditorState(params: {
  registry: PluginRegistry | null;
  mode: PdfDocumentRendererProps["pdfAnnotationEditorMode"];
  color: string | undefined;
}) {
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  if (!annotation) {
    return;
  }

  applyEmbedPdfAnnotationColorDefaults(params.registry, params.color);

  const toolId = getEmbedPdfAnnotationToolId(params.mode);
  annotation.setActiveTool(toolId);
}

export function applyEmbedPdfAnnotationColorDefaults(
  registry: PluginRegistry | null,
  color: string | undefined,
) {
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    registry,
    "annotation",
  );
  if (!annotation) {
    return;
  }

  annotation.setToolDefaults("square", {
    opacity: PDF_IMAGE_SELECTION_OPACITY,
    strokeWidth: PDF_IMAGE_SELECTION_STROKE_WIDTH,
    color: PDF_TRANSPARENT_ANNOTATION_FILL,
    strokeStyle: PdfAnnotationBorderStyle.SOLID,
    ...(color ? { strokeColor: color } : {}),
  });

  if (!color) {
    return;
  }

  for (const toolId of PDF_COLORABLE_TOOL_IDS) {
    if (toolId === "square") {
      continue;
    }

    if (toolId === "freeText") {
      annotation.setToolDefaults(toolId, {
        color: PDF_TRANSPARENT_ANNOTATION_FILL,
        backgroundColor: PDF_TRANSPARENT_ANNOTATION_FILL,
        fontColor: color,
      });
      continue;
    }

    if (PDF_SHAPE_TOOL_IDS.includes(toolId)) {
      annotation.setToolDefaults(toolId, {
        color: PDF_TRANSPARENT_ANNOTATION_FILL,
        strokeWidth: PDF_IMAGE_SELECTION_STROKE_WIDTH,
        strokeColor: color,
      });
      continue;
    }

    annotation.setToolDefaults(toolId, {
      color,
      strokeColor: color,
    });
  }
}
