import type { Effect } from "effect";
import type {
  TranscriptSegment,
  YoutubeAudioStream,
  YoutubeVideoInfo,
} from "@app/common/features/youtube/types";
import type {
  FunctionHandlerDeps,
  YoutubeTranscriptDataPorts,
} from "../core/handlers/types";
import type {
  YoutubeVideoLikeContentEntity,
  YoutubeContentEntity,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";

interface YoutubeApiImage {
  url: string;
  width?: number;
  height?: number;
}

export interface YoutubeChannelInfo {
  id: string;
  title?: string;
  description?: string;
  channelHandle?: string;
  country?: string;
  avatarUrl?: string;
  avatar?: YoutubeApiImage[];
  banner?: YoutubeApiImage[];
  videosCount?: number;
  subscriberCount?: number;
}

export interface YoutubeTranscriptServiceInterface {
  fetchVideoInfo(videoId: string): Effect.Effect<YoutubeVideoInfo, unknown>;
  fetchTranscript(
    videoId: string,
    language: string,
  ): Effect.Effect<TranscriptSegment[], unknown>;
  // Short-lived stream link, used once to transcribe the audio; never store it.
  fetchAudio?(videoId: string): Effect.Effect<YoutubeAudioStream, unknown>;
}

export interface YoutubeChannelServiceInterface {
  fetchChannelInfo(
    channelId: string,
  ): Effect.Effect<YoutubeChannelInfo, unknown>;
}

export type EnrichYoutubeContentInput = {
  entity_id?: string;
  reason?: string;
  waitForEnrichment?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

export interface SummarizeYoutubeTranscriptInput {
  transcript: TranscriptSegment[];
  description?: string;
  entityId?: string;
  youtubeId?: string;
  userId?: string | null;
  signal?: AbortSignal;
  /** Awaited after a failed summary has been reported. */
  onSummaryError?: (error: unknown) => Promise<void>;
}

type YoutubeCaptionsParams = {
  userId: string | null;
  youtubeId: string;
  language?: string;
  currentEntity?: Partial<YoutubeVideoLikeContentEntity> | null;
};

export type YoutubeCaptionsDeps = Pick<
  YoutubeTranscriptDataDeps,
  "isMissingCaptionError"
> & {
  services: Pick<
    YoutubeTranscriptDataDeps["services"],
    "backendSentry" | "logger" | "youtubeTranscripts"
  >;
};

export type YoutubeTranscriptDataDeps = Pick<
  FunctionHandlerDeps,
  | "db"
  | "services"
  | "storage"
  | "contentBillingWorkflow"
  | "mediaEnrichmentWorkflow"
  | "mediaTranscriptionTimingLogs"
> &
  YoutubeTranscriptDataPorts;

export interface YoutubeTranscriptDataLogicInterface {
  hydrateStoredYoutubeTranscript<
    T extends Partial<YoutubeVideoLikeContentEntity>,
  >(
    entity: T,
  ): Effect.Effect<T, unknown>;
  getYoutubeMetadataAndTranscriptForSave(params: {
    userId: string | null;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
    language?: string;
  }): Effect.Effect<Partial<YoutubeContentEntity>, unknown>;
  getYoutubeMetadataData(
    userId: string | null,
    youtubeId: string,
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>,
    options?: YoutubeVideoMetadataOptions,
  ): Effect.Effect<Partial<YoutubeContentEntity>, unknown>;
  getYoutubeTranscriptDataOnly(
    params: YoutubeCaptionsParams,
  ): Effect.Effect<Partial<YoutubeContentEntity>, unknown>;
  /**
   * Transcribes the audio of a video without captions, on the user's request
   * and at their cost. The stream link is short-lived and is not stored.
   * Returns the transcript map, or the no-speech marker when the audio has no
   * speech.
   */
  transcribeYoutubeAudio(params: {
    youtubeId: string;
    billingUserId: string;
  }): Effect.Effect<NonNullable<VideoMediaEntry["transcript"]>, unknown>;
}

export type YoutubeVideoMetadataOptions = {
  initialVideoInfo?: YoutubeVideoInfo | null;
  persistAssets?: boolean;
};
