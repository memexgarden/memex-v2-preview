import type { VideoMediaEntry } from "@app/common/features/page-interactions/types";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";
import { hasResolvedTwitterVideoTranscript } from "@app/common/features/core/utils/social-media/twitter-media";

// A stored transcript is held in object storage and only referenced by
// `transcript_ref` in metadata.
export function hasTwitterVideoTranscript(video: VideoMediaEntry): boolean {
  return (
    hasResolvedTwitterVideoTranscript(video) ||
    (isTranscriptBodyRef(video.transcript_ref) &&
      video.transcript_ref.languages.length > 0)
  );
}
