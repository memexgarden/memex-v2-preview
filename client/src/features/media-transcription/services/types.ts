import type { Effect } from "effect";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";

export interface AudioExtractionServiceInterface {
  getServerTranscriptionUrl(
    videoElement: HTMLVideoElement,
    metadata?: VideoMetadata,
  ): Effect.Effect<string | null, unknown>;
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
