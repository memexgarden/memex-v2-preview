import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import {
  type ContentEntity,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { isVideoTranscriptSelectorEntity } from "@app/common/features/page-interactions/types";
import { resolveContentEntityByAnyId } from "./reference-navigation";

export const YOUTUBE_TIMESTAMP_REFERENCE_TYPES = new Set([
  "video_transcript",
  "transcript-segment",
  "youtube-segment",
  "youtube-range-selector",
]);
export const resolveYoutubeVideoId = (
  ...candidates: Array<string | null | undefined>
): string | undefined => {
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const fromUrl = extractYoutubeIdFromUrl(candidate);
    const normalized = fromUrl ?? candidate;
    if (/^[A-Za-z0-9_-]{11}$/.test(normalized)) {
      return normalized;
    }
  }
  return undefined;
};
export const getYoutubeSegmentReferenceLabel = (params: {
  contentEntities: Record<string, ContentEntity>;
  selectorId?: string | null;
  contentId?: string | null;
}): string | null => {
  const selectorEntity = resolveContentEntityByAnyId<SelectorEntity>(
    params.contentEntities,
    params.selectorId ?? params.contentId ?? undefined,
  );
  if (
    selectorEntity?.type !== "selector" ||
    !isVideoTranscriptSelectorEntity(selectorEntity)
  ) {
    return null;
  }
  const startTime = Number(selectorEntity.start_time);
  if (!Number.isFinite(startTime)) {
    return null;
  }
  return formatSecondsToHHMMSS(startTime);
};
