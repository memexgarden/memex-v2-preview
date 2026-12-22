import { parseTimestamp } from "@app/common/features/core/utils/format-time";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { TranscriptSegmentSelectorEntity } from "@app/common/features/page-interactions/types";
import { mapCanonicalChunkSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";

/**
 * Builds a transcript chunk selector for each segment, at the segment's index
 * in the loaded transcript. Rejects when a segment is no longer loaded.
 */
export function buildTranscriptSegmentSelectors({
  segments,
  transcript,
  targetEntity,
  now,
}: {
  segments: TranscriptSegment[];
  transcript: TranscriptSegment[];
  targetEntity: CachedContentEntity;
  now: number;
}): Promise<TranscriptSegmentSelectorEntity[]> {
  const externalId = targetEntity.external_id ?? targetEntity.id;
  return Promise.all(
    segments.map(async (segment) => {
      const index = transcript.findIndex(
        (candidate) =>
          candidate.offset === segment.offset &&
          candidate.text === segment.text,
      );
      if (index < 0) {
        throw new Error("Transcript segment is no longer loaded");
      }

      const startTime =
        typeof segment.offset === "string"
          ? parseTimestamp(segment.offset)
          : segment.offset;
      const selector: TranscriptSegmentSelectorEntity = {
        id: await mapCanonicalChunkSelectorContentIdDeterministic({
          externalId,
          fieldKey: "transcriptSegment",
          index,
          text: segment.text,
        }),
        type: "selector",
        selector_type: "transcript_chunk",
        target_id: targetEntity.id,
        target_entity: targetEntity,
        external_id: externalId,
        index,
        start_time: startTime,
        end_time:
          Number.isFinite(segment.duration) && segment.duration > 0
            ? startTime + segment.duration
            : undefined,
        speaker_id: segment.speakerId,
        text: segment.text,
        created_at: now,
        updated_at: now,
      };

      return selector;
    }),
  );
}
