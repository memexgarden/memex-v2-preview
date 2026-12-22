import {
  getTranscriptionUsageMicrosForDurationSeconds,
  getTranscriptionUsageMicrosPerHour,
} from "@app/common/features/core/utils/billing/transcription-billing";
import { formatCreditsPrice } from "@app/common/features/core/utils/billing/usage-balance";
import type { ReaderSidebarLogicState } from "../ui/reader-sidebar-types";

/** What the transcription progress header shows. */
export function getTranscriptionProgressView(
  transcription: NonNullable<ReaderSidebarLogicState["transcription"]>,
): { label: string; progressPercent: number | null } {
  const { stage, completedChunks, totalChunks } = transcription;
  if (stage === "downloading") {
    return { label: "Downloading video…", progressPercent: null };
  }
  if (stage === "identifying-speakers") {
    return { label: "Identifying speakers…", progressPercent: 100 };
  }
  if (stage === "transcribing" && totalChunks != null && totalChunks > 0) {
    const done = Math.min(completedChunks, totalChunks);
    return {
      label:
        totalChunks > 1
          ? `Transcribing… ${done} of ${totalChunks} parts done`
          : "Transcribing…",
      progressPercent: Math.round((done / totalChunks) * 100),
    };
  }
  return {
    label: stage === "transcribing" ? "Transcribing…" : "Preparing transcript…",
    progressPercent: null,
  };
}

/** The price of transcribing the audio, from the configured transcription price. */
export function getAudioTranscriptionCostLabel(
  durationSeconds: number | undefined,
): string {
  if (durationSeconds == null || durationSeconds <= 0) {
    return `${formatCreditsPrice(getTranscriptionUsageMicrosPerHour())}/h`;
  }
  const credits = formatCreditsPrice(
    getTranscriptionUsageMicrosForDurationSeconds(durationSeconds),
  );
  return `${credits} ${credits === "1" ? "credit" : "credits"}`;
}
