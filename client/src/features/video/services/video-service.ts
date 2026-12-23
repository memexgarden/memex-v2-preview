import { collectOrderedNativeVideos } from "../utils/ordered-native-videos";
import { NativeVideoPlayer } from "../utils/native-video-player";
import { YoutubeIframePlayer } from "../utils/youtube-iframe-player";
import type {
  VideoPlayer,
  VideoService as VideoServiceInterface,
  YoutubeIframeApiNamespace,
} from "../types";

type WindowWithYoutubeIframeApi = Window & {
  YT?: Partial<YoutubeIframeApiNamespace>;
  onYouTubeIframeAPIReady?: () => void;
};

const youtubeIframeApiLoadPromises = new WeakMap<
  Window,
  Promise<YoutubeIframeApiNamespace>
>();

export class VideoService implements VideoServiceInterface {
  private playersCache = new WeakMap<HTMLElement, VideoPlayer>();

  createYoutubeIframeApiPlayer: VideoServiceInterface["createYoutubeIframeApiPlayer"] =
    async ({ element, options, signal }) => {
      const api = await loadYoutubeIframeApi(
        element.ownerDocument.defaultView ?? window,
      );
      signal.throwIfAborted();
      return new api.Player(element, options);
    };

  async findFirstVideoPlayer(): Promise<VideoPlayer | null> {
    const players = await this.findVideoPlayers();
    return players[0] ?? null;
  }

  async findVideoPlayers(): Promise<VideoPlayer[]> {
    const players: VideoPlayer[] = [];

    for (const video of collectOrderedNativeVideos()) {
      players.push(this.getOrCreateNativeVideoPlayer(video));
    }

    const iframes = document.querySelectorAll("iframe");
    for (const iframe of Array.from(iframes)) {
      if (!iframe.isConnected) {
        continue;
      }
      const player = this.tryCreateIframePlayer(iframe);
      if (player) {
        players.push(player);
      }
    }

    return players;
  }

  async findNativeVideoPlayerByPosterUrl(
    posterUrl: string,
  ): Promise<VideoPlayer | null> {
    const normalizedPosterUrl = normalizePosterUrl(posterUrl);
    if (!normalizedPosterUrl) {
      return null;
    }

    const nativeVideos = document.querySelectorAll("video");
    for (const video of Array.from(nativeVideos)) {
      const candidatePosterUrls = [
        normalizePosterUrl(video.getAttribute("poster")),
        normalizePosterUrl(video.poster),
      ];
      const matched = candidatePosterUrls.some(
        (candidate) => candidate === normalizedPosterUrl,
      );

      if (matched) {
        return this.getOrCreateNativeVideoPlayer(video);
      }
    }
    return null;
  }

  private getOrCreateNativeVideoPlayer(video: HTMLVideoElement): VideoPlayer {
    let player = this.playersCache.get(video);
    if (!player) {
      player = new NativeVideoPlayer(video);
      this.playersCache.set(video, player);
    }
    return player;
  }

  private tryCreateIframePlayer(iframe: HTMLIFrameElement): VideoPlayer | null {
    try {
      const src = iframe.src;
      if (isYoutubeEmbedUrl(src)) {
        let player = this.playersCache.get(iframe);
        if (!player) {
          player = new YoutubeIframePlayer({
            iframe,
            loadIframeApi: loadYoutubeIframeApi,
          });
          this.playersCache.set(iframe, player);
        } else if (player instanceof YoutubeIframePlayer) {
          player.resumeMessageDelivery();
        }
        return player;
      }
    } catch (e) {
      // Treat errors while inspecting the iframe or creating its player as no match.
    }
    return null;
  }
}

function loadYoutubeIframeApi(
  ownerWindow: Window,
): Promise<YoutubeIframeApiNamespace> {
  const apiWindow = ownerWindow as WindowWithYoutubeIframeApi;
  if (apiWindow.YT?.Player) {
    return Promise.resolve(apiWindow.YT as YoutubeIframeApiNamespace);
  }
  if ("happyDOM" in ownerWindow) {
    return Promise.reject(
      new Error("YouTube iframe API loading is unavailable in tests"),
    );
  }

  const existingPromise = youtubeIframeApiLoadPromises.get(ownerWindow);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = new Promise<YoutubeIframeApiNamespace>((resolve, reject) => {
    const previousReadyCallback = apiWindow.onYouTubeIframeAPIReady;

    const doc = ownerWindow.document;
    const existingScript = doc.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    const script = existingScript ?? doc.createElement("script");
    const cleanup = () => {
      script.removeEventListener("error", onError);
      if (apiWindow.onYouTubeIframeAPIReady === onReady) {
        apiWindow.onYouTubeIframeAPIReady = previousReadyCallback;
      }
    };
    const fail = (error: unknown) => {
      cleanup();
      if (!existingScript) script.remove();
      reject(error);
    };
    const onError = () => {
      fail(new Error("Failed to load YouTube iframe API"));
    };
    const onReady = () => {
      if (apiWindow.YT?.Player) {
        cleanup();
        resolve(apiWindow.YT as YoutubeIframeApiNamespace);
      } else {
        fail(new Error("YouTube iframe API loaded without Player"));
      }
      previousReadyCallback?.();
    };

    apiWindow.onYouTubeIframeAPIReady = onReady;
    script.addEventListener("error", onError);
    if (existingScript) return;

    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    try {
      (doc.head ?? doc.body ?? doc.documentElement).appendChild(script);
    } catch (error) {
      fail(error);
    }
  }).catch((error) => {
    youtubeIframeApiLoadPromises.delete(ownerWindow);
    throw error;
  });

  youtubeIframeApiLoadPromises.set(ownerWindow, promise);
  return promise;
}

function normalizePosterUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function isYoutubeEmbedUrl(src: string): boolean {
  return (
    src.includes("youtube.com/embed/") ||
    src.includes("youtube-nocookie.com/embed/")
  );
}
