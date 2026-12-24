import type { Effect } from "effect";
import type {
  TranscriptionProvider,
  TranscriptionQuality,
} from "@app/common/features/transcription/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../core/types";
import type { ContentBillingWorkflow } from "../entitlements/types";
import type { BackendDatabaseClient } from "../core/database/database";

interface MediaTranscriptionSegment {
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
  /** Ends the request and its retries. */
  signal?: AbortSignal;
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

export type MediaTranscriptionOperations = {
  transcribeMediaUrlWithBilling: (params: {
    deps: MediaTranscriptionDeps;
    url: string;
    redactMediaUrlFromTrace?: boolean;
    billing?: MediaTranscriptionBilling | null;
    speakerId?: boolean;
    transcriptionQuality?: TranscriptionQuality;
    transcriptionProvider?: TranscriptionProvider;
    mediaMimeType?: string;
    mediaDurationMs?: number | null;
    transcriptionProgress?: {
      processingRequestId: string;
      mediaKey: string;
    };
  }) => Effect.Effect<MediaTranscriptionResponse, unknown>;
};

export type MediaTranscriptionDeps = {
  mediaEnrichmentWorkflow: Pick<
    FunctionHandlerDeps["mediaEnrichmentWorkflow"],
    "prepareTranscriptionCharge"
  >;
  services: Pick<
    BackendServicesModules,
    "backendSentry" | "logger" | "mediaTranscription" | "xaiSpeechToText"
  >;
  contentBillingWorkflow: Pick<
    ContentBillingWorkflow,
    "assertCanStartSaveStep" | "chargeUsageBalance"
  >;
  storage?: BackendStorageModules | null;
  db?: BackendDatabaseClient | null;
  mediaTranscriptionTimingLogs: boolean;
};

export type MediaTranscriptionBilling = {
  userId: string;
  action: string;
  details?: Record<string, unknown>;
};
/** The provider already did its work, so only the store can be tried again. */
export class TranscriptStoreError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "TranscriptStoreError";
  }
}
