import type { Effect } from "effect";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";

export interface AudioExtractionServiceInterface {
  getServerTranscriptionUrl(
    videoElement: HTMLVideoElement,
    metadata?: VideoMetadata,
  ): Promise<string | null>;
  extractAudioFromVideo(
    videoElement: HTMLVideoElement,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<
    {
      audioBlob: Blob;
      duration: number;
    },
    unknown
  >;
}
