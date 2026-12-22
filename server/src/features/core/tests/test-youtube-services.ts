import type {
  TranscriptSegment,
  YoutubeVideoInfo,
} from "@app/common/features/youtube/types";
import type {
  YoutubeChannelInfo,
  YoutubeChannelVideo,
  YoutubeChannelVideosFetchOptions,
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../../youtube/types";
import { ONE_PIXEL_GIF_DATA_URL } from "./test-service-images";

export type TestYoutubeTranscriptServiceOptions = {
  transcriptsByVideoId?: Record<string, TranscriptSegment[]>;
  videoInfoById?: Record<string, YoutubeVideoInfo>;
  fetchTranscript?: (
    videoId: string,
    language: string,
  ) => Promise<TranscriptSegment[]>;
  fetchVideoInfo?: (videoId: string) => Promise<YoutubeVideoInfo>;
};

export type TestYoutubeChannelServiceOptions = {
  channelInfoById?: Record<string, YoutubeChannelInfo>;
  channelVideosById?: Record<string, YoutubeChannelVideo[]>;
  searchChannels?: (query: string) => Promise<YoutubeChannelInfo[]>;
  fetchChannelInfo?: (channelId: string) => Promise<YoutubeChannelInfo>;
  fetchChannelVideos?: (
    channelId: string,
    options?: YoutubeChannelVideosFetchOptions,
  ) => Promise<YoutubeChannelVideo[]>;
  fetchChannelVideoPage?: YoutubeChannelServiceInterface["fetchChannelVideoPage"];
};

function buildDefaultYoutubeTranscript(
  videoId: string,
  language: string,
): TranscriptSegment[] {
  return [
    {
      text: `Test transcript for ${videoId} (${language})`,
      start: 0,
      offset: 0,
      duration: 2,
    },
  ];
}

function buildDefaultYoutubeVideoInfo(videoId: string): YoutubeVideoInfo {
  return {
    id: videoId,
    title: `Test YouTube video ${videoId}`,
    length_seconds: "120",
    channel_title: `Test channel ${videoId}`,
    channel_id: `channel-${videoId}`,
    description: `Test description for ${videoId}`,
    publish_date: "2024-01-01",
    thumbnail_url: ONE_PIXEL_GIF_DATA_URL,
    video_url: `https://cdn.example.com/youtube/${videoId}.mp4`,
    audio_url: `https://cdn.example.com/youtube/${videoId}.mp3`,
  };
}

export class TestYoutubeTranscriptService implements YoutubeTranscriptServiceInterface {
  private transcriptsByVideoId = new Map<string, TranscriptSegment[]>();
  private videoInfoById = new Map<string, YoutubeVideoInfo>();

  constructor(private options: TestYoutubeTranscriptServiceOptions = {}) {
    for (const [videoId, transcript] of Object.entries(
      options.transcriptsByVideoId ?? {},
    )) {
      this.transcriptsByVideoId.set(videoId, transcript);
    }
    for (const [videoId, videoInfo] of Object.entries(
      options.videoInfoById ?? {},
    )) {
      this.videoInfoById.set(videoId, videoInfo);
    }
  }

  setTranscript(params: { videoId: string; transcript: TranscriptSegment[] }) {
    this.transcriptsByVideoId.set(params.videoId, params.transcript);
  }

  setVideoInfo(params: { videoId: string; videoInfo: YoutubeVideoInfo }) {
    this.videoInfoById.set(params.videoId, params.videoInfo);
  }

  async fetchTranscript(
    videoId: string,
    language: string,
  ): Promise<TranscriptSegment[]> {
    if (this.options.fetchTranscript) {
      return this.options.fetchTranscript(videoId, language);
    }

    return (
      this.transcriptsByVideoId.get(videoId) ??
      buildDefaultYoutubeTranscript(videoId, language)
    );
  }

  async fetchVideoInfo(videoId: string): Promise<YoutubeVideoInfo> {
    if (this.options.fetchVideoInfo) {
      return this.options.fetchVideoInfo(videoId);
    }

    return (
      this.videoInfoById.get(videoId) ?? buildDefaultYoutubeVideoInfo(videoId)
    );
  }
}

function buildDefaultYoutubeChannelInfo(channelId: string): YoutubeChannelInfo {
  return {
    id: channelId,
    title: `Test channel ${channelId}`,
    description: `Test description for ${channelId}`,
    channelHandle: `@test-${channelId}`,
    avatarUrl: ONE_PIXEL_GIF_DATA_URL,
    videosCount: 0,
    avatar: [
      {
        url: ONE_PIXEL_GIF_DATA_URL,
        width: 88,
        height: 88,
      },
    ],
    banner: [
      {
        url: ONE_PIXEL_GIF_DATA_URL,
        width: 1280,
        height: 351,
      },
    ],
  };
}

export class TestYoutubeChannelService implements YoutubeChannelServiceInterface {
  private channelInfoById = new Map<string, YoutubeChannelInfo>();
  private channelVideosById = new Map<string, YoutubeChannelVideo[]>();

  constructor(private options: TestYoutubeChannelServiceOptions = {}) {
    for (const [channelId, channelInfo] of Object.entries(
      options.channelInfoById ?? {},
    )) {
      this.channelInfoById.set(channelId, channelInfo);
    }
    for (const [channelId, channelVideos] of Object.entries(
      options.channelVideosById ?? {},
    )) {
      this.channelVideosById.set(channelId, channelVideos);
    }
  }

  async searchChannels(query: string): Promise<YoutubeChannelInfo[]> {
    return this.options.searchChannels?.(query) ?? [];
  }

  setChannelInfo(params: {
    channelId: string;
    channelInfo: YoutubeChannelInfo;
  }) {
    this.channelInfoById.set(params.channelId, params.channelInfo);
  }

  async fetchChannelInfo(channelId: string): Promise<YoutubeChannelInfo> {
    if (this.options.fetchChannelInfo) {
      return this.options.fetchChannelInfo(channelId);
    }

    return (
      this.channelInfoById.get(channelId) ??
      buildDefaultYoutubeChannelInfo(channelId)
    );
  }

  setChannelVideos(params: {
    channelId: string;
    videos: YoutubeChannelVideo[];
  }) {
    this.channelVideosById.set(params.channelId, params.videos);
  }

  async fetchChannelVideoPage(
    channelId: string,
    options?: Parameters<
      NonNullable<YoutubeChannelServiceInterface["fetchChannelVideoPage"]>
    >[1],
  ) {
    if (this.options.fetchChannelVideoPage) {
      return this.options.fetchChannelVideoPage(channelId, options);
    }
    if (options?.pageToken) {
      throw new Error(
        `Unexpected YouTube history page token: ${options.pageToken}`,
      );
    }
    return { videos: await this.fetchChannelVideos(channelId) };
  }

  async fetchChannelVideos(
    channelId: string,
    options: YoutubeChannelVideosFetchOptions = {},
  ): Promise<YoutubeChannelVideo[]> {
    if (this.options.fetchChannelVideos) {
      return this.options.fetchChannelVideos(channelId, options);
    }

    const videos = this.channelVideosById.get(channelId) ?? [
      {
        videoId: `test-video-${channelId}`,
        title: `Test video for ${channelId}`,
        description: `Test video description for ${channelId}`,
        thumbnailUrl: ONE_PIXEL_GIF_DATA_URL,
        publishedText: "1 day ago",
      },
    ];
    const publishedAfterTime = options.publishedAfter
      ? Date.parse(options.publishedAfter)
      : Number.NaN;
    const filteredVideos = Number.isFinite(publishedAfterTime)
      ? videos.filter((video) => {
          const publishedAtTime = video.publishedAt
            ? Date.parse(video.publishedAt)
            : Number.NaN;
          return (
            !Number.isFinite(publishedAtTime) ||
            publishedAtTime >= publishedAfterTime
          );
        })
      : videos;

    return options.limit === undefined
      ? filteredVideos
      : filteredVideos.slice(0, options.limit);
  }
}
