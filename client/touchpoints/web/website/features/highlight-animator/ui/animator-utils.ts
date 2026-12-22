import type { FrameRect, PageFrameSize } from "./animator-types";

export const MIN_SPEED_DURATION_MS = 700;
export const MAX_SPEED_DURATION_MS = 3600;
export const DEFAULT_EXPORT_LONG_EDGE = 1080;
export const MOBILE_VIDEO_ASPECT_RATIO = 9 / 16;

export function createFrameId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `highlight-animator-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeWebsiteUrl(value: string): string | null {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return null;
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmedValue);
  if (hasScheme && !/^https?:\/\//i.test(trimmedValue)) {
    return null;
  }
  try {
    const parsedUrl = new URL(
      hasScheme ? trimmedValue : `https://${trimmedValue}`,
    );
    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:"
      ? parsedUrl.toString()
      : null;
  } catch {
    return null;
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampFrame(frame: FrameRect): FrameRect {
  const width = clamp(frame.width, 18, 100);
  const height = clamp(frame.height, 16, 100);
  const x = clamp(frame.x, 0, 100 - width);
  const y = clamp(frame.y, 0, 100 - height);
  return {
    x,
    y,
    width,
    height,
  };
}

export function clampPageFrameSize(size: PageFrameSize): PageFrameSize {
  return {
    width: clamp(size.width, 24, 100),
    height: clamp(size.height, 45, 100),
  };
}

export function getMobilePageFrameSize(surface: HTMLElement): PageFrameSize {
  const surfaceRect = surface.getBoundingClientRect();
  const targetHeight = surfaceRect.height;
  const targetWidth = targetHeight * MOBILE_VIDEO_ASPECT_RATIO;
  const widthPercent =
    surfaceRect.width > 0 ? (targetWidth / surfaceRect.width) * 100 : 45;
  return clampPageFrameSize({
    width: widthPercent,
    height: 100,
  });
}

export function normalizeHexColor(value: string): string | null {
  const trimmedValue = value.trim();
  const hex = trimmedValue.startsWith("#")
    ? trimmedValue.slice(1)
    : trimmedValue;
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex
      .split("")
      .map((character) => `${character}${character}`)
      .join("")
      .toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return `#${hex.toLowerCase()}`;
  }
  return null;
}

export function getSpeedDurationFromSliderValue(value: number): number {
  const progress = clamp(value, 0, 100) / 100;
  return Math.round(
    MAX_SPEED_DURATION_MS -
      (MAX_SPEED_DURATION_MS - MIN_SPEED_DURATION_MS) * progress,
  );
}

export function getSliderValueFromSpeedDuration(durationMs: number): number {
  const clampedDuration = clamp(
    durationMs,
    MIN_SPEED_DURATION_MS,
    MAX_SPEED_DURATION_MS,
  );
  return Math.round(
    ((MAX_SPEED_DURATION_MS - clampedDuration) /
      (MAX_SPEED_DURATION_MS - MIN_SPEED_DURATION_MS)) *
      100,
  );
}

export function getInitialUrl(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return new URLSearchParams(window.location.search).get("url") ?? "";
}

export function getFrameExportSize(
  surface: HTMLElement,
  frame: FrameRect,
): {
  width: number;
  height: number;
} {
  const surfaceRect = surface.getBoundingClientRect();
  const frameWidthPx = Math.max(320, (surfaceRect.width * frame.width) / 100);
  const frameHeightPx = Math.max(
    240,
    (surfaceRect.height * frame.height) / 100,
  );
  const longEdge = Math.max(frameWidthPx, frameHeightPx);
  const scale = Math.min(1, DEFAULT_EXPORT_LONG_EDGE / longEdge);
  return {
    width: Math.max(320, Math.round(frameWidthPx * scale)),
    height: Math.max(240, Math.round(frameHeightPx * scale)),
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
