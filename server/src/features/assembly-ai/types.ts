import type { Effect } from "effect";

/** Transcription stops here, so the provider never works past what was paid. */
export interface AssemblyAITranscriptionLimit {
  maxDurationSeconds: number;
}

export interface AssemblyAITranscription {
  transcript: Array<{
    offset: string;
    text: string;
    duration: number;
  }>;
  transcriptText: string;
}

export interface AssemblyAIServiceInterface {
  transcribeAudioFile(
    audioUrl: string,
    options: AssemblyAITranscriptionLimit,
  ): Effect.Effect<AssemblyAITranscription, unknown>;
  transcribeAudioBuffer(
    audioBuffer: Buffer,
    options: AssemblyAITranscriptionLimit,
  ): Effect.Effect<AssemblyAITranscription, unknown>;
  getTranscriptStatus(transcriptId: string): Effect.Effect<unknown, unknown>;
}
