export interface VideoPlayer {
  isConnected?(): boolean;
  getDuration(): number | undefined;
  getCurrentTime(): number | undefined;
  setCurrentTime(time: number, options?: { preservePlayback?: boolean }): void;
  getPlaybackRate?(): number | undefined;
  setPlaybackRate?(rate: number): void;
  setDefaultPlaybackRate?(rate: number): void;
  getVideoUrl(): string | undefined;
  getScreenshot(): Promise<{ base64: string; mimeType: string } | null>;
  getMetadata(): { title?: string; channel?: string };
  onLoadedMetadata(callback: () => void): void;
  onDurationChange(callback: () => void): void;
  onTimeUpdate(callback: () => void): void;
  onRateChange?(callback: () => void): void;
  removeListeners(): void;
}

export interface YoutubeIframeApiPlayer {
  loadVideoById(args: { videoId: string; startSeconds?: number }): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  getDuration?(): number;
  getCurrentTime?(): number;
  getPlaybackRate?(): number;
  setPlaybackRate?(rate: number): void;
  getVideoData?(): { title?: string; author?: string };
  destroy(): void;
}

export interface YoutubeIframeApiPlayerOptions {
  height?: string;
  width?: string;
  videoId?: string;
  playerVars?: Record<string, unknown>;
  events?: {
    onReady?: (event: { target: YoutubeIframeApiPlayer }) => void;
    onStateChange?: () => void;
    onPlaybackRateChange?: () => void;
  };
}

export interface YoutubeIframeApiNamespace {
  Player: new (
    element: HTMLElement,
    options: YoutubeIframeApiPlayerOptions,
  ) => YoutubeIframeApiPlayer;
}

export interface VideoService {
  createYoutubeIframeApiPlayer(input: {
    element: HTMLElement;
    options: YoutubeIframeApiPlayerOptions;
    signal: AbortSignal;
  }): Promise<YoutubeIframeApiPlayer>;
  findVideoPlayers(): Promise<VideoPlayer[]>;
  findFirstVideoPlayer(): Promise<VideoPlayer | null>;
  findNativeVideoPlayerByPosterUrl(
    posterUrl: string,
  ): Promise<VideoPlayer | null>;
}
