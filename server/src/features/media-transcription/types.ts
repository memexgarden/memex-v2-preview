import type { TranscriptionProvider } from "@app/common/features/transcription/types";

export interface MediaTranscriptionSegment {
  start: number;
  end: number;
  text: string;
  speakerId?: string;
}

export interface MediaTranscriptionResponse {
  text?: string;
  segments?: MediaTranscriptionSegment[];
  transcription_info?: {
    language?: string;
    duration?: number;
  };
  provider_error?: {
    message: string;
    code?: string;
    status?: number;
  };
  _debug?: {
    mode: "test";
    worker: {
      selectedPath?: "url-session-hls" | "streamed-mp4";
      stages: Array<{
        name: string;
        status: "succeeded" | "failed" | "skipped";
        durationMs?: number;
        details?: Record<string, unknown>;
      }>;
    };
    container?: {
      stages: Array<{
        name: string;
        status: "succeeded" | "failed" | "skipped";
        durationMs?: number;
        details?: Record<string, unknown>;
      }>;
    };
  };
}

export interface MediaTranscriptionTestModeOptions {
  enabled: true;
  includeDebugReport?: boolean;
  mockTranscript: MediaTranscriptionResponse;
}

export type MediaTranscriptionOptions = {
  testMode?: MediaTranscriptionTestModeOptions;
  transcriptionProvider?: TranscriptionProvider;
  elevenLabsApiKey?: string;
  speakerId?: boolean;
  mediaMimeType?: string;
  language?: string;
  chunkDurationSeconds?: number;
  chunkConcurrency?: number;
  sampleSeconds?: number;
  minSpeakerSeconds?: number;
  minSpeakerRatio?: number;
  reconciliationThreshold?: number;
  requestTimeoutMs?: number;
  mediaBytesPayload?: {
    mediaBase64: string;
    mimeType: string;
    fileName?: string;
  };
  progress?: {
    processingRequestId: string;
    mediaKey: string;
  };
};

export interface MediaTranscriptionServiceInterface {
  transcribeMediaUrl(
    url: string,
    options?: MediaTranscriptionOptions,
  ): Promise<MediaTranscriptionResponse>;
  transcribeMediaBytes(
    media: {
      bytes: Uint8Array;
      mimeType: string;
      fileName?: string;
    },
    options?: MediaTranscriptionOptions,
  ): Promise<MediaTranscriptionResponse>;
}
