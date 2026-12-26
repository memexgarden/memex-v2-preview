import type { Effect } from "effect";
import type {
  MediaTranscription,
  VideoMetadata,
} from "@app/common/features/media-transcription/types";

export interface TranscribeMediaInput {
  audioUrl?: string;
  audioBase64?: string;
  metadata?: VideoMetadata;
  identifiers?: string[];
}

export interface TranscriptionsWorkflow {
  transcribeMedia(
    payload: TranscribeMediaInput,
    userId: string | null,
  ): Effect.Effect<MediaTranscription, unknown>;
}
