import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";

export const getCanonicalEntityId = (
  entity: ContentEntity | null,
  fallbackId?: string,
): string | undefined => {
  const contentId = (entity as { content_id?: unknown } | null)?.content_id;
  if (typeof contentId === "string" && contentId.trim().length > 0) {
    return contentId;
  }

  if (entity?.id) {
    return entity.id;
  }
  return fallbackId;
};

export const resolveYoutubeVideoId = (
  ...candidates: Array<string | undefined>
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
