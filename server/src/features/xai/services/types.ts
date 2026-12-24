import type { MediaTranscriptionResponse } from "../../media-transcription/types";

export interface XaiSpeechToTextServiceInterface {
  transcribeMediaUrl(
    url: string,
    options?: {
      language?: string;
      signal?: AbortSignal;
    },
  ): Promise<MediaTranscriptionResponse>;
}
