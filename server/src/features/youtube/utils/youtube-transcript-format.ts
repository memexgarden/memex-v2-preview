import type { TranscriptSegment as StoredTranscriptSegment } from "@app/common/features/transcript-display/types";
import type { TranscriptSegment as YoutubeTranscriptSegment } from "@app/common/features/youtube/types";
import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";
import { normalizeNumericValue } from "./get-transcript-data";

/** Timed lines of a transcript, or null when no caption is in the range. */
export function formatYoutubeTranscript(
  transcriptData: StoredTranscriptSegment[],
  options?: { startTime?: number; endTime?: number },
): string | null {
  const transcriptForClustering: YoutubeTranscriptSegment[] =
    transcriptData.map((segment) => ({
      text: segment.text,
      start: normalizeNumericValue(
        (segment as { start?: unknown }).start ?? segment.offset,
      ),
      offset: normalizeNumericValue(segment.offset),
      duration: normalizeNumericValue(segment.duration),
    }));

  const clustered = clusterTranscript({
    transcript: transcriptForClustering,
    minDuration: options?.startTime !== undefined ? 10 : 30,
    maxDuration: options?.startTime !== undefined ? 30 : 60,
    startTime: options?.startTime,
    endTime: options?.endTime,
  });

  if (clustered.length === 0) {
    return null;
  }

  const lastSegment = clustered[clustered.length - 1];
  const totalDuration = lastSegment
    ? lastSegment.offset + lastSegment.duration
    : 0;
  const showHours = totalDuration >= 3600;

  return clustered
    .map((s) => {
      const seconds = Math.floor(s.offset);
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const resS = seconds % 60;

      const timeStr = showHours
        ? `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${resS.toString().padStart(2, "0")}`
        : `${m.toString().padStart(2, "0")}:${resS.toString().padStart(2, "0")}`;

      return `[${timeStr}] - ${s.text}`;
    })
    .join("\n");
}
