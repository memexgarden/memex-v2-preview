import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractTwitterVideoMediaEntries,
  extractTwitterYoutubeMediaEntries,
} from "@app/common/features/core/utils/social-media/twitter-media";
import { normalizeString } from "./normalize-string";

export function hasTranscribableMediaCandidate(
  media: TweetContentEntity["media"],
): boolean {
  return (
    extractTwitterVideoMediaEntries(media).length > 0 ||
    extractTwitterYoutubeMediaEntries(media).length > 0
  );
}

export function getMissingTranscriptFailureReason(
  media: TweetContentEntity["media"],
): string {
  const videoEntries = extractTwitterVideoMediaEntries(media);
  const youtubeEntries = extractTwitterYoutubeMediaEntries(media);

  const failedVideo = videoEntries.find(
    (entry) => entry.transcript_status === "failed",
  );
  if (failedVideo) {
    return failedVideo.transcript_error
      ? `Tweet video transcription failed: ${failedVideo.transcript_error}`
      : "Tweet video transcription failed";
  }

  if (videoEntries.some((entry) => entry.transcript_status === "unavailable")) {
    return "Tweet video transcription unavailable: no audio stream found";
  }

  if (videoEntries.some((entry) => entry.transcript_status === "empty")) {
    return "Tweet video transcription returned no usable transcript";
  }

  if (videoEntries.length > 0 || youtubeEntries.length > 0) {
    return "Tweet media found, but no transcript is available yet";
  }

  return "No video or YouTube media found on target tweet";
}

export function isEnrichmentDoneStatus(entity: TweetContentEntity): boolean {
  return (
    normalizeString((entity as { status?: unknown }).status) ===
    "enrichment-done"
  );
}
