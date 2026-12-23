import type { MediaTranscriptionResponse } from "../../media-transcription/types";

export interface XaiSpeechToTextServiceInterface {
  transcribeMediaUrl(
    url: string,
    options?: {
      language?: string;
    },
  ): Promise<MediaTranscriptionResponse>;
}
