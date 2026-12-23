export const PDF_ZOOM_MIN_PERCENT = 25;
export const PDF_ZOOM_MAX_PERCENT = 400;
const PDF_ZOOM_DEFAULT_PERCENT = 100;

export function clampPdfZoomPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return PDF_ZOOM_DEFAULT_PERCENT;
  }
  return Math.min(
    PDF_ZOOM_MAX_PERCENT,
    Math.max(PDF_ZOOM_MIN_PERCENT, Math.round(value)),
  );
}

export function parsePdfZoomPercentInput(value: string): number | null {
  const normalized = value.replace("%", "").trim();
  if (!normalized) {
    return null;
  }
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return clampPdfZoomPercent(parsed);
}
