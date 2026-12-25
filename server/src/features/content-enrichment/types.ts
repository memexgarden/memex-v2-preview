import type { Effect } from "effect";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type { ContentSummaryWorkflow } from "../core/handlers/content-enrichment-workflow-types";
import type {
  BackendStorageModules,
  BackendServicesModules,
} from "../core/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { ContentBillingWorkflow } from "../entitlements/types";
import type { BackendDatabaseClient } from "../core/database/database";
import type { TranscriptionQuality } from "@app/common/features/transcription/types";
import type { MediaTranscriptionResponse } from "../media-transcription/types";

export type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../core/utils/deferred-enrichment";

export type TranscribeMediaUrlCandidatesWithBilling =
  typeof import("./utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;

type SpeakerIdentification =
  typeof import("./utils/speaker-identification").identifyTranscriptSpeakerIdsEffect;

export type IdentifyTranscriptSpeakerIds = (
  params: Parameters<SpeakerIdentification>[0] & { signal?: AbortSignal },
) => Promise<Effect.Success<ReturnType<SpeakerIdentification>>>;

export type EnrichVideoMediaSummaries =
  VideoSummaryOperations["enrichVideoMediaSummaries"];

export type HasMissingVideoMediaSummaries =
  typeof import("./utils/enrich-video-media-summaries").hasMissingVideoMediaSummaries;

export type CreateDeferredEnrichContentResult =
  typeof import("../core/utils/deferred-enrichment").createDeferredEnrichContentResult;

export type ContentEnrichmentTiming = {
  speakerIdentification: boolean;
  transcription: boolean;
};

export interface ContentEnrichmentLogicInterface {
  enrichContent(
    payload: EnrichContentInput,
  ): Effect.Effect<EnrichContentOutput, unknown>;
}

export const RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION = 1200;

export const RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY = 82;

export type VideoSummaryOperations = {
  enrichVideoMediaSummaries: <TMedia extends { type: string }>(params: {
    contentSummaryWorkflow: Pick<
      ContentSummaryWorkflow,
      "summarizeForIndexing"
    >;
    contentBodies: BackendStorageModules["contentBodies"];
    userId?: string | null;
    media: TMedia[];
    signal?: AbortSignal;
    onError?: (
      error: unknown,
      context: { mediaIndex: number; language: string },
    ) => void | Promise<void>;
  }) => Promise<VideoMediaSummaryEnrichmentResult<TMedia>>;
  hasMissingVideoMediaSummaries: <TMedia extends { type: string }>(
    media: TMedia[],
    requestedLanguage?: string,
  ) => boolean;
};

export type VideoMediaSummaryEnrichmentResult<TMedia extends { type: string }> =
  {
    media: TMedia[];
    updated: boolean;
    missingSummaries: boolean;
  };

export type RemoteImageOperations = {
  uploadRemoteImageWithRailwayFallback: (params: {
    deps: RemoteImageStorageDeps;
    sourceUrl: string;
    storagePath: string;
    contentType: string;
    entityId: string;
    userId?: string;
    optimizeStage: string;
    fetchFailureMessage: string;
    quality?: number;
    maxDimension?: number;
    extras?: Record<string, string | number | boolean | null | undefined>;
  }) => Promise<void>;
};

export type RemoteImageStorageDeps = Pick<
  FunctionHandlerDeps,
  "storage" | "services"
>;

export type MediaCandidateTranscriptionParams<T> = {
  deps: MediaCandidateTranscriptionDeps;
  transcriptionWorkflow: Pick<
    FunctionHandlerDeps["mediaEnrichmentWorkflow"],
    "transcribeMediaUrlWithBilling" | "prepareTranscriptionCharge"
  >;
  urls: Array<string | undefined | null>;
  redactMediaUrlFromTrace?: boolean;
  billing?: MediaCandidateBilling | null;
  speakerId?: boolean;
  transcriptionQuality?: TranscriptionQuality;
  mediaDurationMs?: number | null;
  transcriptionProgress?: {
    processingRequestId: string;
    mediaKey: string;
  };
  mapResult: (
    transcription: MediaTranscriptionResponse,
  ) => EmptyTranscriptionResult<T>;
};

export type MediaCandidateTranscriptionResult<T> =
  TranscriptionCandidateSuccess<T> | TranscriptionCandidateEmpty | null;

export type MediaCandidateOperations = {
  transcribeMediaUrlCandidatesWithBilling: <T>(
    params: MediaCandidateTranscriptionParams<T> & { signal?: AbortSignal },
  ) => Promise<MediaCandidateTranscriptionResult<T>>;
};

type MediaCandidateTranscriptionDeps = {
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

export type MediaCandidateBilling = {
  userId: string;
  action: string;
  details?: Record<string, unknown>;
};

type EmptyTranscriptionResult<T> = T | null | undefined;

type TranscriptionCandidateSuccess<T> = {
  status: "success";
  usedUrl: string;
  transcription: MediaTranscriptionResponse;
  mappedResult: T;
};

export type TranscriptionCandidateEmpty = {
  status: "empty";
  usedUrl: string;
  transcription: MediaTranscriptionResponse;
};
