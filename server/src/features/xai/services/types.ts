import type { Effect } from "effect";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";

export interface XaiSpeechToTextServiceInterface {
  transcribeMediaUrl(
    url: string,
    options?: { language?: string },
  ): Effect.Effect<MediaTranscriptionResponse, unknown>;
}
