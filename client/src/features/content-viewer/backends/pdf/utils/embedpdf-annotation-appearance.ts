import {
  type PdfAnnotationObject,
  PdfAnnotationSubtype,
} from "@embedpdf/models";
import { buildEmbedPdfAnnotationsFromMemexSelector } from "../embedpdf-annotations";
import type { PendingEmbedPdfAnnotationAppearancePatch } from "./pdf-renderer-types";
import {
  getPdfTextMarkupSubtype,
  isTextMarkupAnnotation,
} from "./embedpdf-annotation-kinds";

export const PDF_TRANSPARENT_ANNOTATION_FILL = "transparent";

export type EmbedPdfHighlightAnnotationDraft = ReturnType<
  typeof buildEmbedPdfAnnotationsFromMemexSelector
>[number];

export function buildEmbedPdfAnnotationColorPatch(
  annotation: PdfAnnotationObject,
  color: string,
) {
  const patch: Partial<
    Record<"color" | "strokeColor" | "backgroundColor" | "fontColor", string>
  > = {};

  switch (annotation.type) {
    case PdfAnnotationSubtype.HIGHLIGHT:
    case PdfAnnotationSubtype.UNDERLINE:
    case PdfAnnotationSubtype.STRIKEOUT:
    case PdfAnnotationSubtype.SQUIGGLY:
      patch.color = color;
      patch.strokeColor = color;
      break;
    case PdfAnnotationSubtype.TEXT:
    case PdfAnnotationSubtype.STAMP:
      patch.color = color;
      break;
    case PdfAnnotationSubtype.INK:
    case PdfAnnotationSubtype.LINE:
    case PdfAnnotationSubtype.POLYLINE:
    case PdfAnnotationSubtype.POLYGON:
    case PdfAnnotationSubtype.SQUARE:
    case PdfAnnotationSubtype.CIRCLE:
      patch.color = PDF_TRANSPARENT_ANNOTATION_FILL;
      patch.strokeColor = color;
      break;
    case PdfAnnotationSubtype.FREETEXT:
      patch.color = PDF_TRANSPARENT_ANNOTATION_FILL;
      patch.backgroundColor = PDF_TRANSPARENT_ANNOTATION_FILL;
      patch.fontColor = color;
      break;
    default:
      break;
  }

  return patch;
}

export function applyEmbedPdfAnnotationAppearancePatch(
  annotation: PdfAnnotationObject,
  patch?: PendingEmbedPdfAnnotationAppearancePatch,
): PdfAnnotationObject {
  if (!patch) {
    return annotation;
  }

  let nextAnnotation = annotation;
  if (patch.textMarkupStyle && isTextMarkupAnnotation(nextAnnotation)) {
    nextAnnotation = {
      ...nextAnnotation,
      type: getPdfTextMarkupSubtype(patch.textMarkupStyle),
    } as PdfAnnotationObject;
  }
  if (patch.color) {
    nextAnnotation = {
      ...nextAnnotation,
      ...buildEmbedPdfAnnotationColorPatch(nextAnnotation, patch.color),
    } as PdfAnnotationObject;
  }

  return nextAnnotation;
}

export function mergeEmbedPdfAnnotationAppearancePatch(
  existing: PendingEmbedPdfAnnotationAppearancePatch | undefined,
  patch: PendingEmbedPdfAnnotationAppearancePatch,
): PendingEmbedPdfAnnotationAppearancePatch {
  return {
    ...existing,
    ...patch,
  };
}

export function buildEmbedPdfAnnotationSyncPatch(params: {
  current: PdfAnnotationObject;
  target: EmbedPdfHighlightAnnotationDraft;
}): Partial<PdfAnnotationObject> {
  const patch: Record<string, unknown> = {};

  if ("strokeColor" in params.target && params.target.strokeColor != null) {
    const nextColor = params.target.strokeColor;

    switch (params.current.type) {
      case PdfAnnotationSubtype.HIGHLIGHT:
      case PdfAnnotationSubtype.UNDERLINE:
      case PdfAnnotationSubtype.STRIKEOUT:
      case PdfAnnotationSubtype.SQUIGGLY:
        if (
          ("color" in params.current && params.current.color !== nextColor) ||
          (!("color" in params.current) &&
            (!("strokeColor" in params.current) ||
              params.current.strokeColor !== nextColor))
        ) {
          patch.color = nextColor;
        }
        if (
          !("strokeColor" in params.current) ||
          params.current.strokeColor !== nextColor
        ) {
          patch.strokeColor = nextColor;
        }
        break;
      case PdfAnnotationSubtype.TEXT:
        if (
          ("color" in params.current && params.current.color !== nextColor) ||
          (!("color" in params.current) &&
            (!("strokeColor" in params.current) ||
              params.current.strokeColor !== nextColor))
        ) {
          patch.color = nextColor;
        }
        if (
          !("strokeColor" in params.current) ||
          params.current.strokeColor !== nextColor
        ) {
          patch.strokeColor = nextColor;
        }
        break;
      case PdfAnnotationSubtype.INK:
      case PdfAnnotationSubtype.LINE:
      case PdfAnnotationSubtype.POLYLINE:
      case PdfAnnotationSubtype.POLYGON:
      case PdfAnnotationSubtype.SQUARE:
      case PdfAnnotationSubtype.CIRCLE:
        if (
          !("color" in params.current) ||
          params.current.color !== PDF_TRANSPARENT_ANNOTATION_FILL
        ) {
          patch.color = PDF_TRANSPARENT_ANNOTATION_FILL;
        }
        if (
          !("strokeColor" in params.current) ||
          params.current.strokeColor !== nextColor
        ) {
          patch.strokeColor = nextColor;
        }
        break;
      default:
        break;
    }
  }

  if (params.current.type === PdfAnnotationSubtype.FREETEXT) {
    if (
      "color" in params.target &&
      params.target.color != null &&
      (!("color" in params.current) ||
        params.current.color !== params.target.color)
    ) {
      patch.color = params.target.color;
    }
    if (
      "backgroundColor" in params.target &&
      params.target.backgroundColor != null &&
      (!("backgroundColor" in params.current) ||
        params.current.backgroundColor !== params.target.backgroundColor)
    ) {
      patch.backgroundColor = params.target.backgroundColor;
    }
  }

  if (
    "fontColor" in params.target &&
    params.target.fontColor != null &&
    (!("fontColor" in params.current) ||
      params.current.fontColor !== params.target.fontColor)
  ) {
    patch.fontColor = params.target.fontColor;
  }

  return patch as Partial<PdfAnnotationObject>;
}
