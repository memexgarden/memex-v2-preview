import type { KindleImportAnnotation } from "@app/common/features/books/kindle-import";
import type { ExtractedKindlePayload } from "./kindle-library-parsing";

function parseKindleTimestampMs(value?: string | null): number | null {
  if (!value) {
    return null;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getAnnotationUpdatedAtMs(
  annotation: KindleImportAnnotation,
): number | null {
  const timestamps = [annotation.updatedAt, annotation.createdAt]
    .map(parseKindleTimestampMs)
    .filter((value): value is number => value != null);

  return timestamps.length > 0 ? Math.max(...timestamps) : null;
}

export function filterPayloadForDelta(params: {
  payload: ExtractedKindlePayload;
  since: string | null | undefined;
}): ExtractedKindlePayload {
  const sinceMs = parseKindleTimestampMs(params.since);
  if (sinceMs == null) {
    return params.payload;
  }

  return {
    ...params.payload,
    annotations: params.payload.annotations.filter((annotation) => {
      const updatedAtMs = getAnnotationUpdatedAtMs(annotation);
      return updatedAtMs == null || updatedAtMs > sinceMs;
    }),
  };
}
