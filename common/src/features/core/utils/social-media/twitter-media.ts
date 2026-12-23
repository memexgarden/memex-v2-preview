import type {
  ImageMediaEntry,
  TweetContentEntity,
  TweetYoutubeMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type {
  LegacyImageAnalysis,
  LegacyTwitterMediaShape,
} from "@app/common/features/twitter/types";
import {
  extractTwitterBroadcastUrls,
  getTwitterBroadcastId,
} from "./twitter-broadcasts";
import {
  buildLegacyTwitterImageMediaEntries,
  buildLegacyTwitterVideoMediaEntries,
  getTwitterMediaKey,
  isNonEmptyString,
  isTwitterTranscriptMap,
  normalizeTwitterImageAnalysis,
  normalizeTwitterMediaFromArray,
} from "./twitter-media-normalizers";

export function normalizeTwitterMediaEntries(
  value: LegacyTwitterMediaShape | unknown,
): TweetContentEntity["media"] {
  if (Array.isArray(value)) {
    return normalizeTwitterMediaFromArray(value, {});
  }

  const shape =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as LegacyTwitterMediaShape)
      : {};
  const legacyImageAnalysis = normalizeTwitterImageAnalysis(
    shape.image_analysis,
  );

  const combinedMedia = [
    ...normalizeTwitterMediaFromArray(shape.media, legacyImageAnalysis),
    ...buildLegacyTwitterImageMediaEntries(shape.images, legacyImageAnalysis),
    ...buildLegacyTwitterVideoMediaEntries(shape.videos),
  ];

  // Broadcast cards are links rather than attached media in X's tweet payload.
  for (const url of extractTwitterBroadcastUrls(shape.text)) {
    if (
      !combinedMedia.some(
        (entry) =>
          entry.type === "video" &&
          getTwitterBroadcastId(entry.original_url) ===
            getTwitterBroadcastId(url),
      )
    ) {
      combinedMedia.push({ type: "video", original_url: url });
    }
  }

  const dedupedMedia: TweetContentEntity["media"] = [];
  const seenKeys = new Set<string>();

  for (const entry of combinedMedia) {
    const key = getTwitterMediaKey(entry);
    if (key && seenKeys.has(key)) {
      continue;
    }
    if (key) {
      seenKeys.add(key);
    }
    dedupedMedia.push(entry);
  }

  return dedupedMedia;
}

export function extractTwitterImageMediaEntries(
  value: LegacyTwitterMediaShape | unknown,
): ImageMediaEntry[] {
  return normalizeTwitterMediaEntries(value).filter(
    (entry): entry is ImageMediaEntry => entry.type === "image",
  );
}

export function extractTwitterVideoThumbnailEntries(
  value: LegacyTwitterMediaShape | unknown,
): ImageMediaEntry[] {
  return normalizeTwitterMediaEntries(value)
    .flatMap((entry) =>
      entry.type === "video" && entry.thumbnail ? [entry.thumbnail] : [],
    )
    .filter((entry): entry is ImageMediaEntry => entry != null);
}

export function extractTwitterVideoMediaEntries(
  value: LegacyTwitterMediaShape | unknown,
): VideoMediaEntry[] {
  return normalizeTwitterMediaEntries(value).filter(
    (entry): entry is VideoMediaEntry => entry.type === "video",
  );
}

export function extractTwitterYoutubeMediaEntries(
  value: LegacyTwitterMediaShape | unknown,
): TweetYoutubeMediaEntry[] {
  return normalizeTwitterMediaEntries(value).filter(
    (entry): entry is TweetYoutubeMediaEntry => entry.type === "youtube",
  );
}

export function hasResolvedTwitterVideoTranscript(
  value: Pick<VideoMediaEntry, "transcript"> | unknown,
): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return isTwitterTranscriptMap(
    (value as Pick<VideoMediaEntry, "transcript">).transcript,
  );
}

export function extractTwitterImageAnalysisMap(
  value: LegacyTwitterMediaShape | unknown,
): LegacyImageAnalysis {
  const imageEntries = [
    ...extractTwitterImageMediaEntries(value),
    ...extractTwitterVideoThumbnailEntries(value),
  ];
  const descriptionsByKey: LegacyImageAnalysis = {};

  for (const entry of imageEntries) {
    if (!isNonEmptyString(entry.description)) {
      continue;
    }

    const key = entry.asset_id ?? entry.original_url;
    if (!key) {
      continue;
    }

    descriptionsByKey[key] = {
      description: entry.description.trim(),
    };
  }

  return descriptionsByKey;
}
