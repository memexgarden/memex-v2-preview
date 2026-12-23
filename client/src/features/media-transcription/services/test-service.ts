import { Effect } from "effect";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";
import type { AudioExtractionServiceInterface } from "./types";

export class TestAudioExtractionService implements AudioExtractionServiceInterface {
  private serverTranscriptionUrl: string | null =
    "https://media.test/audio.mp4";

  setServerTranscriptionUrl(url: string | null) {
    this.serverTranscriptionUrl = url;
  }

  getServerTranscriptionUrl(
    _videoElement: HTMLVideoElement,
    _metadata?: VideoMetadata,
  ): Effect.Effect<string | null, unknown> {
    return Effect.sync(() => this.serverTranscriptionUrl);
  }

  private extractionResult: {
    audioBlob: Blob;
    audioUrl: string;
    duration: number;
    directUrl?: string;
  } = {
    audioBlob: new Blob(["test-audio"], { type: "audio/wav" }),
    audioUrl: "blob:test-audio",
    duration: 1,
    directUrl: "https://media.test/audio.mp4",
  };

  setExtractionResult(result: {
    audioBlob: Blob;
    audioUrl: string;
    duration: number;
    directUrl?: string;
  }) {
    this.extractionResult = result;
  }

  extractAudioFromVideo(
    _videoElement: HTMLVideoElement,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<
    {
      audioBlob: Blob;
      audioUrl: string;
      duration: number;
      directUrl?: string;
    },
    unknown
  > {
    return Effect.suspend(() =>
      options?.signal?.aborted
        ? Effect.fail(options.signal.reason)
        : Effect.succeed(this.extractionResult),
    );
  }
}
