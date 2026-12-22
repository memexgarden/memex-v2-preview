import {
  type PdfAnnotationObject,
  PdfAnnotationSubtype,
} from "@embedpdf/models";
import type { PdfTextMarkupStyle } from "../../../types";

export type EmbedPdfRectangleAnnotation = Extract<
  PdfAnnotationObject,
  { type: PdfAnnotationSubtype.SQUARE }
>;

export function isRectLikeAnnotation(
  annotation: PdfAnnotationObject,
): annotation is EmbedPdfRectangleAnnotation {
  return annotation.type === PdfAnnotationSubtype.SQUARE;
}

export function isPaintedPdfAnnotation(
  annotation: PdfAnnotationObject,
): boolean {
  return (
    annotation.type === PdfAnnotationSubtype.HIGHLIGHT ||
    annotation.type === PdfAnnotationSubtype.UNDERLINE ||
    annotation.type === PdfAnnotationSubtype.STRIKEOUT ||
    annotation.type === PdfAnnotationSubtype.SQUIGGLY ||
    annotation.type === PdfAnnotationSubtype.SQUARE ||
    annotation.type === PdfAnnotationSubtype.CIRCLE ||
    annotation.type === PdfAnnotationSubtype.LINE ||
    annotation.type === PdfAnnotationSubtype.POLYLINE ||
    annotation.type === PdfAnnotationSubtype.POLYGON ||
    annotation.type === PdfAnnotationSubtype.INK ||
    annotation.type === PdfAnnotationSubtype.FREETEXT ||
    annotation.type === PdfAnnotationSubtype.TEXT ||
    annotation.type === PdfAnnotationSubtype.STAMP
  );
}

export function isTextMarkupAnnotation(
  annotation: PdfAnnotationObject,
): boolean {
  return (
    annotation.type === PdfAnnotationSubtype.HIGHLIGHT ||
    annotation.type === PdfAnnotationSubtype.UNDERLINE ||
    annotation.type === PdfAnnotationSubtype.STRIKEOUT ||
    annotation.type === PdfAnnotationSubtype.SQUIGGLY
  );
}

export function getPdfTextMarkupType(
  annotation: PdfAnnotationObject,
): PdfTextMarkupStyle {
  if (annotation.type === PdfAnnotationSubtype.UNDERLINE) {
    return "underline";
  }
  if (annotation.type === PdfAnnotationSubtype.STRIKEOUT) {
    return "strikeout";
  }
  if (annotation.type === PdfAnnotationSubtype.SQUIGGLY) {
    return "squiggly";
  }
  return "highlight";
}

export function getPdfTextMarkupSubtype(style: PdfTextMarkupStyle) {
  switch (style) {
    case "underline":
      return PdfAnnotationSubtype.UNDERLINE;
    case "strikeout":
      return PdfAnnotationSubtype.STRIKEOUT;
    case "squiggly":
      return PdfAnnotationSubtype.SQUIGGLY;
    case "highlight":
      return PdfAnnotationSubtype.HIGHLIGHT;
  }
}
