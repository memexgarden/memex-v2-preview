import type { RawRecord } from "./raw-tweet-record";

type TweetVideoSource = {
  thumbnail_url?: string;
  original_url?: string;
  transcript_source_url?: string;
};
const MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE = 900_000;

function getSortedTwitterMp4Variants(
  variants: RawRecord[] | undefined,
): Array<{ url: string; bitrate?: number }> {
  return (variants ?? [])
    .map((variant) => {
      if (
        typeof variant.url !== "string" ||
        typeof variant.content_type !== "string" ||
        variant.content_type !== "video/mp4"
      ) {
        return null;
      }

      return {
        url: variant.url,
        ...(typeof variant.bitrate === "number"
          ? { bitrate: variant.bitrate }
          : {}),
      };
    })
    .filter(
      (variant): variant is { url: string; bitrate?: number } =>
        variant != null,
    )
    .sort((a, b) => {
      const aBitrate =
        typeof a.bitrate === "number" ? a.bitrate : Number.POSITIVE_INFINITY;
      const bBitrate =
        typeof b.bitrate === "number" ? b.bitrate : Number.POSITIVE_INFINITY;

      return aBitrate - bBitrate;
    });
}

function getTwitterHlsVariantUrl(
  variants: RawRecord[] | undefined,
): string | undefined {
  return (variants ?? []).find(
    (variant) =>
      typeof variant.url === "string" &&
      typeof variant.content_type === "string" &&
      variant.content_type === "application/x-mpegURL",
  )?.url as string | undefined;
}

function getPreferredTwitterTranscriptSourceUrl(params: {
  hlsVariantUrl?: string;
  mp4Variants: Array<{ url: string; bitrate?: number }>;
}): string | undefined {
  if (params.hlsVariantUrl) {
    return params.hlsVariantUrl;
  }

  const { mp4Variants } = params;
  return (
    mp4Variants
      .toReversed()
      .find(
        (variant) =>
          typeof variant.bitrate === "number" &&
          variant.bitrate <= MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE,
      )?.url ?? mp4Variants[0]?.url
  );
}

function getPreferredTwitterOriginalVideoUrl(
  mp4Variants: Array<{ url: string; bitrate?: number }>,
): string | undefined {
  const lowestBitrateVariant = mp4Variants.find(
    (variant) => typeof variant.bitrate === "number",
  );

  return lowestBitrateVariant?.url ?? mp4Variants[0]?.url;
}

export function extractTweetVideoUrls(mediaEntry: RawRecord): TweetVideoSource {
  const thumbnailUrl = mediaEntry.media_url_https as string | undefined;
  const videoInfo = mediaEntry.video_info as RawRecord | undefined;
  const variants = videoInfo?.variants as RawRecord[] | undefined;
  const hlsVariantUrl = getTwitterHlsVariantUrl(variants);
  const mp4Variants = getSortedTwitterMp4Variants(variants);
  const originalUrl = getPreferredTwitterOriginalVideoUrl(mp4Variants);
  const transcriptSourceUrl = getPreferredTwitterTranscriptSourceUrl({
    hlsVariantUrl,
    mp4Variants,
  });

  return {
    ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
    ...(originalUrl ? { original_url: originalUrl } : {}),
    ...(transcriptSourceUrl
      ? { transcript_source_url: transcriptSourceUrl }
      : {}),
  };
}
