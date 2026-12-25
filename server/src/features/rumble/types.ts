import type { Effect } from "effect";
import type { TranscriptSegment } from "@app/common/features/youtube/types";

export interface RumbleVideoData {
  videoId: string;
  url: string;
  title: string;
  description?: string;
  authorName?: string;
  authorUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  /** Language key for the transcript map, e.g. `en` for `en-auto` captions. */
  transcriptLanguage: string;
  transcript: TranscriptSegment[];
}

export interface RumbleChannelData {
  channelPath: string;
  url: string;
  title: string;
  description?: string;
  avatarUrl?: string;
  followerCount?: number;
}

/** Rumble acquisition is supplied by the configured social-provider adapter. */
export interface RumbleServiceInterface {
  fetchVideo(videoUrl: string): Effect.Effect<RumbleVideoData, unknown>;
  fetchChannel(channelUrl: string): Effect.Effect<RumbleChannelData, unknown>;
}

export type { RumbleSaveWorkflow } from "./logic/rumble-save-logic";
