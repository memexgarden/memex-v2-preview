import { getInOrderTranscriptSegments } from "@app/common/features/media-transcription/transcription-progress";
import type { ContentProcessingTranscriptionProgress } from "@app/common/features/media-transcription/types";
import type { ReaderSidebarLogicState } from "../ui/reader-sidebar-types";

/** Progress is shown for the first video of the post. */
const TRANSCRIPT_MEDIA_KEY = "0";

/** The progress, and the transcript so far once it has a section. */
export function getTranscriptionProgressState(
  progress: ContentProcessingTranscriptionProgress,
): Pick<ReaderSidebarLogicState, "transcription"> &
  Partial<Pick<ReaderSidebarLogicState, "transcript" | "showTranscript">> {
  const mediaProgress =
    progress.progressByMediaKey[TRANSCRIPT_MEDIA_KEY] ?? null;
  const transcriptSoFar = getInOrderTranscriptSegments(
    progress.chunks,
    TRANSCRIPT_MEDIA_KEY,
  );
  return {
    transcription: {
      stage: mediaProgress?.stage ?? null,
      completedChunks: mediaProgress?.completedChunks ?? 0,
      totalChunks: mediaProgress?.totalChunks ?? null,
    },
    ...(transcriptSoFar.length > 0
      ? { transcript: transcriptSoFar, showTranscript: "success" as const }
      : {}),
  };
}
