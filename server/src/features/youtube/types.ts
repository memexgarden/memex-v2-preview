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

export interface YoutubeChannelVideo {
  videoId: string;
  title?: string;
  description?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
  publishedText?: string;
}

export interface YoutubeChannelVideoPage {
  videos: YoutubeChannelVideo[];
  nextPageToken?: string;
}

interface YoutubeChannelVideoPageFetchOptions {
  pageToken?: string;
}

export interface YoutubeTranscriptServiceInterface {
  fetchVideoInfo(videoId: string): Promise<YoutubeVideoInfo>;
  fetchTranscript(
    videoId: string,
    language: string,
  ): Promise<TranscriptSegment[]>;
  // Short-lived stream link, used once to transcribe the audio; never store it.
  fetchAudio?(videoId: string): Promise<YoutubeAudioStream>;
}

export interface YoutubeChannelServiceInterface {
  fetchChannelInfo(channelId: string): Promise<YoutubeChannelInfo>;
  searchChannels(query: string): Promise<YoutubeChannelInfo[]>;
  fetchChannelVideoPage?(
    channelId: string,
    options?: YoutubeChannelVideoPageFetchOptions,
  ): Promise<YoutubeChannelVideoPage>;
  fetchChannelVideos(
    channelId: string,
    options?: YoutubeChannelVideosFetchOptions,
  ): Promise<YoutubeChannelVideo[]>;
}

export interface YoutubeChannelVideosFetchOptions {
  limit?: number;
  publishedAfter?: string;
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
  /** Awaited after a failed summary has been reported. */
  onSummaryError?: (error: unknown) => Promise<void>;
}

type YoutubeCaptionOperations = {
  readYoutubeCaptions: (
    deps: YoutubeCaptionsDeps,
    params: {
      userId: string | null;
      youtubeId: string;
      language?: string;
      currentEntity?: Partial<YoutubeVideoLikeContentEntity> | null;
    },
  ) => Promise<Partial<YoutubeContentEntity>>;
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
  ): Promise<T>;
  hydrateStoredYoutubeTranscriptEffect<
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
  }): Promise<Partial<YoutubeContentEntity>>;
  getYoutubeMetadataData(
    userId: string | null,
    youtubeId: string,
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>,
    options?: YoutubeVideoMetadataOptions,
  ): Promise<Partial<YoutubeContentEntity>>;
  getYoutubeTranscriptDataOnly(
    params: Parameters<YoutubeCaptionOperations["readYoutubeCaptions"]>[1],
  ): Promise<Partial<YoutubeContentEntity>>;
  /**
   * Transcribes the audio of a video without captions, on the user's request
   * and at their cost. The stream link is short-lived and is not stored.
   * Returns the transcript map, or the no-speech marker when the audio has no
   * speech.
   */
  transcribeYoutubeAudio(params: {
    youtubeId: string;
    billingUserId: string;
  }): Promise<NonNullable<VideoMediaEntry["transcript"]>>;
  getYoutubeTranscriptData(
    userId: string | null,
    youtubeId: string,
    language?: string,
  ): Promise<YoutubeContentEntity>;
  getFormattedYoutubeTranscript(
    userId: string | null,
    youtubeId: string,
    options?: {
      startTime?: number;
      endTime?: number;
      language?: string;
    },
  ): Promise<string | null>;
}

export type YoutubeVideoMetadataOptions = {
  initialVideoInfo?: YoutubeVideoInfo | null;
  persistAssets?: boolean;
};
