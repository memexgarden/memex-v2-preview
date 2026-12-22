import { getAnonymousUserColor } from "@/features/core/utils/annotation-colors/anonymous-user-color";
import { DEFAULT_HIGHLIGHT_COLORS } from "@app/common/features/users/types";
import {
  type PdfAnnotationObject,
  PdfAnnotationSubtype,
} from "@embedpdf/models";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
} from "./pdf-renderer-types";

export function getHighlightColorValue(params: {
  color?: number;
  userId?: string | null;
  context: Pick<PdfRendererContext, "globalLogic">;
}): string {
  const colorId = params.color ?? 1;
  const userId = params.userId?.trim();
  const currentUserId = params.context.globalLogic.state.user?.id?.trim();
  if (colorId === 1 && userId && userId !== currentUserId) {
    return (
      params.context.globalLogic.state.publicUserProfilesById?.[userId]
        ?.color ?? getAnonymousUserColor(userId)
    );
  }

  const colors =
    params.context.globalLogic.plugins.settings.state.settings?.highlightColors
      .config.colors ?? DEFAULT_HIGHLIGHT_COLORS;
  const colorsArray = Array.isArray(colors)
    ? colors
    : Object.values(
        colors as Record<string, { id: string; label: string; value: string }>,
      );

  return (
    colorsArray.find((color) => Number(color.id) === colorId)?.value ??
    DEFAULT_HIGHLIGHT_COLORS[1].value
  );
}

export function getFocusedPdfSelectorColor(params: {
  colorValue: string;
  colorUtils: PdfDocumentRendererProps["context"]["uiCapabilities"]["annotations"]["colorUtils"];
}): string {
  const rgb = params.colorUtils.parseRgb(params.colorValue);
  if (!rgb) {
    return params.colorValue;
  }

  const [h, s, l] = params.colorUtils.rgbToHsl(rgb.r, rgb.g, rgb.b);
  const focusedSaturation = Math.min(100, s + 18);
  const focusedLightness = Math.max(0, l - 8);
  const [r, g, b] = params.colorUtils.hslToRgb(
    h,
    focusedSaturation,
    focusedLightness,
  );
  return `rgb(${r}, ${g}, ${b})`;
}

export function getPdfAnnotationColorId(params: {
  annotation: PdfAnnotationObject;
  context: Pick<PdfRendererContext, "globalLogic">;
}): number {
  const freeTextFontColor =
    params.annotation.type === PdfAnnotationSubtype.FREETEXT &&
    "fontColor" in params.annotation &&
    typeof params.annotation.fontColor === "string"
      ? params.annotation.fontColor
      : undefined;
  const colorValue =
    freeTextFontColor ??
    ("strokeColor" in params.annotation &&
    typeof params.annotation.strokeColor === "string"
      ? params.annotation.strokeColor
      : "color" in params.annotation &&
          typeof params.annotation.color === "string"
        ? params.annotation.color
        : "fontColor" in params.annotation &&
            typeof params.annotation.fontColor === "string"
          ? params.annotation.fontColor
          : undefined);
  if (!colorValue) {
    return 1;
  }

  const colors =
    params.context.globalLogic.plugins.settings.state.settings?.highlightColors
      .config.colors ?? DEFAULT_HIGHLIGHT_COLORS;
  const colorsArray = Array.isArray(colors)
    ? colors
    : Object.values(
        colors as Record<string, { id: string; label: string; value: string }>,
      );
  const matchedColor = colorsArray.find(
    (color) => color.value.toLowerCase() === colorValue.toLowerCase(),
  );
  return matchedColor ? Number(matchedColor.id) : 1;
}

export function getPdfSelectionDefaultColor(params: {
  context: Pick<PdfRendererContext, "globalLogic">;
  colorId?: number;
  colorValue?: string;
}): { color: number; colorValue?: string } {
  const settings = params.context.globalLogic.plugins.settings.state.settings;
  const colors =
    settings?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS;
  const colorsArray = Array.isArray(colors) ? colors : Object.values(colors);

  if (params.colorId != null && Number.isFinite(params.colorId)) {
    return {
      color: params.colorId,
      colorValue:
        params.colorValue ??
        colorsArray.find((entry) => Number(entry.id) === params.colorId)?.value,
    };
  }

  if (params.colorValue != null) {
    const matchedColor = colorsArray.find(
      (entry) => entry.value.toLowerCase() === params.colorValue?.toLowerCase(),
    );
    if (matchedColor != null) {
      return {
        color: Number(matchedColor.id),
        colorValue: matchedColor.value,
      };
    }
  }

  const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

  return {
    color,
    colorValue: colorsArray.find((entry) => Number(entry.id) === color)?.value,
  };
}
