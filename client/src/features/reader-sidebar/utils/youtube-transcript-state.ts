import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import {
  clusterTranscript,
  getTranscriptClusterDurationBounds,
} from "@app/common/features/core/utils/social-media/cluster-transcript";
import { extractPrimaryYoutubeVideoEntry } from "@app/common/features/core/utils/social-media/youtube-media";
import type { FetchTranscriptResult } from "@/features/youtube/logic/types";
import type { ReaderSidebarLogicState } from "../ui/reader-sidebar-types";
import { getAudioTranscriptionCostLabel } from "./transcription-labels";

/**
 * The panel state for a fetched YouTube transcript: the clustered sections,
 * or the audio transcription offer when the video has no captions.
 */
export function getYoutubeTranscriptState(
  result: NonNullable<FetchTranscriptResult>,
): Pick<
  ReaderSidebarLogicState,
  "transcript" | "showTranscript" | "noCaptions"
> {
  if (result.transcriptStatus === "unavailable") {
    return {
      transcript: [],
      showTranscript: "success",
      noCaptions: {
        costLabel: getAudioTranscriptionCostLabel(
          extractPrimaryYoutubeVideoEntry(result.entity)?.duration,
        ),
      },
    };
  }

  const clustered = clusterTranscript({
    transcript: result.transcript,
    ...getTranscriptClusterDurationBounds(result.transcript),
  });

  return {
    transcript: clustered.map((segment) => ({
      offset: formatSecondsToHHMMSS(segment.offset),
      duration: segment.duration,
      text: segment.text,
    })),
    showTranscript: "success",
    noCaptions: null,
  };
}
