import type {
  VideoPlayer,
  YoutubeIframeApiNamespace,
  YoutubeIframeApiPlayer,
} from "../types";

export class YoutubeIframePlayer implements VideoPlayer {
  private ready = false;
  private currentTime = 0;
  private duration = 0;
  private playbackRate = 1;
  private lastReportedDuration = 0;
  private videoData: { title?: string; author?: string } = {};
  private iframeApiPlayer: YoutubeIframeApiPlayer | null = null;
  private timeUpdateListeners: (() => void)[] = [];
  private loadedMetadataListeners: (() => void)[] = [];
  private durationChangeListeners: (() => void)[] = [];
  private rateChangeListeners: (() => void)[] = [];
  private intervalId?: ReturnType<typeof setInterval>;
  private messageListener?: (event: MessageEvent) => void;
  private wantsMessages = true;
  private pendingCommands: { func: string; args: unknown[] }[] = [];

  private readonly iframe: HTMLIFrameElement;

  constructor(
    private readonly deps: {
      iframe: HTMLIFrameElement;
      loadIframeApi: (
        ownerWindow: Window,
      ) => Promise<YoutubeIframeApiNamespace>;
    },
  ) {
    this.iframe = deps.iframe;
    this.init();
  }

  isConnected() {
    return this.iframe.isConnected;
  }

  private async init() {
    let srcChanged = false;
    try {
      const url = new URL(this.iframe.src);
      if (url.searchParams.get("enablejsapi") !== "1") {
        url.searchParams.set("enablejsapi", "1");
        srcChanged = true;
      }
      if (!url.searchParams.has("origin")) {
        url.searchParams.set("origin", window.location.origin);
        srcChanged = true;
      }
      if (srcChanged) {
        this.iframe.src = url.toString();
      }
    } catch (e) {
      return;
    }

    if (srcChanged) {
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 2000);
        this.iframe.addEventListener(
          "load",
          () => {
            clearTimeout(timeout);
            resolve(null);
          },
          { once: true },
        );
      });
    }

    this.messageListener = (event: MessageEvent) => {
      if (event.source !== this.iframe.contentWindow) {
        return;
      }

      let data: {
        event: string;
        info?: {
          currentTime?: number;
          duration?: number;
          playbackRate?: number;
          videoData?: {
            title?: string;
            author?: string;
          };
        };
      };
      try {
        data = JSON.parse(event.data);
      } catch (e) {
        return;
      }

      if (data.event === "onReady") {
        this.ready = true;
        this.checkDuration();
        this.flushPendingCommands();
      } else if (data.event === "infoDelivery") {
        if (data.info) {
          if (data.info.currentTime != null) {
            this.currentTime = data.info.currentTime;
          }
          if (data.info.duration != null) {
            this.duration = data.info.duration;
            this.notifyDurationChange();
            this.checkDuration();
          }
          if (data.info.playbackRate != null) {
            this.updatePlaybackRateFromPlayer(data.info.playbackRate);
          }
          if (data.info.videoData != null) {
            this.videoData = {
              title: data.info.videoData.title,
              author: data.info.videoData.author,
            };
          }
        }
      } else if (data.event === "initialDelivery") {
        if (data.info) {
          if (data.info.duration != null) {
            this.duration = data.info.duration;
            this.notifyDurationChange();
            this.checkDuration();
          }
          if (data.info.playbackRate != null) {
            this.updatePlaybackRateFromPlayer(data.info.playbackRate);
          }
          if (data.info.videoData != null) {
            this.videoData = {
              title: data.info.videoData.title,
              author: data.info.videoData.author,
            };
          }
        }
      }
    };

    if (this.wantsMessages) this.attachMessageListener();

    void this.initializeIframeApiPlayer();
  }

  resumeMessageDelivery() {
    if (this.wantsMessages) return;
    this.wantsMessages = true;
    this.attachMessageListener();
  }

  private attachMessageListener() {
    if (!this.messageListener) return;
    window.addEventListener("message", this.messageListener);

    this.iframe.contentWindow?.postMessage(
      JSON.stringify({ event: "listening" }),
      "*",
    );
  }

  private async initializeIframeApiPlayer() {
    const ownerWindow = this.iframe.ownerDocument.defaultView ?? window;
    try {
      const api = await this.deps.loadIframeApi(ownerWindow);
      if (this.iframeApiPlayer) {
        return;
      }

      this.iframeApiPlayer = new api.Player(this.iframe, {
        events: {
          onReady: () => {
            this.ready = true;
            this.updateFromIframeApi();
            this.checkDuration();
            this.flushPendingCommands();
          },
          onStateChange: () => {
            this.updateFromIframeApi();
          },
          onPlaybackRateChange: () => {
            this.updateFromIframeApi();
          },
        },
      });
    } catch {
      // Keep the direct postMessage implementation as a fallback for
      // contexts where the iframe API is blocked or unavailable.
    }
  }

  private updateFromIframeApi() {
    const player = this.iframeApiPlayer;
    if (!player) {
      return;
    }

    const duration = player.getDuration?.();
    if (duration != null && !isNaN(duration) && duration > 0) {
      this.duration = duration;
      this.notifyDurationChange();
      this.checkDuration();
    }

    const currentTime = player.getCurrentTime?.();
    if (currentTime != null && !isNaN(currentTime)) {
      this.currentTime = currentTime;
    }

    const playbackRate = player.getPlaybackRate?.();
    if (playbackRate != null && !isNaN(playbackRate)) {
      this.updatePlaybackRateFromPlayer(playbackRate);
    }

    const videoData = player.getVideoData?.();
    if (videoData) {
      this.videoData = {
        title: videoData.title,
        author: videoData.author,
      };
    }
  }

  private updatePlaybackRateFromPlayer(playbackRate: number) {
    if (!Number.isFinite(playbackRate) || playbackRate <= 0) {
      return;
    }
    if (this.playbackRate === playbackRate) {
      return;
    }
    this.playbackRate = playbackRate;
    for (const cb of this.rateChangeListeners) {
      cb();
    }
  }

  private checkDuration() {
    if (this.duration && !isNaN(this.duration) && this.duration > 0) {
      const listeners = [...this.loadedMetadataListeners];
      this.loadedMetadataListeners = [];
      for (const cb of listeners) {
        cb();
      }
    }
  }

  private notifyDurationChange() {
    if (
      !this.duration ||
      isNaN(this.duration) ||
      this.duration <= 0 ||
      this.duration === this.lastReportedDuration
    ) {
      return;
    }

    this.lastReportedDuration = this.duration;
    for (const cb of this.durationChangeListeners) {
      cb();
    }
  }

  getDuration() {
    this.updateFromIframeApi();
    return this.duration;
  }

  getCurrentTime() {
    this.updateFromIframeApi();
    return this.currentTime;
  }

  setCurrentTime(time: number, options?: { preservePlayback?: boolean }) {
    this.currentTime = time;
    if (this.ready && this.iframeApiPlayer?.seekTo) {
      this.iframeApiPlayer.seekTo(time, true);
      if (!options?.preservePlayback) this.iframeApiPlayer.playVideo();
      return;
    }
    this.sendCommand("seekTo", [time, true]);
    if (!options?.preservePlayback) this.sendCommand("playVideo", []);
  }

  getPlaybackRate() {
    this.updateFromIframeApi();
    return this.playbackRate;
  }

  setPlaybackRate(rate: number) {
    this.playbackRate = rate;
    this.iframeApiPlayer?.setPlaybackRate?.(rate);
    this.sendCommand("setPlaybackRate", [rate]);
  }

  private sendCommand(func: string, args: unknown[]) {
    this.postCommand(func, args);

    if (!this.ready) {
      this.pendingCommands.push({ func, args });
    }
  }

  private flushPendingCommands() {
    const commands = this.pendingCommands;
    this.pendingCommands = [];
    for (const command of commands) {
      this.postCommand(command.func, command.args);
    }
  }

  private postCommand(func: string, args: unknown[]) {
    this.iframe.contentWindow?.postMessage(
      JSON.stringify({
        event: "command",
        func,
        args,
      }),
      "*",
    );
  }

  getVideoUrl() {
    const src = this.iframe.src;
    const match = src.match(/\/embed\/([^/?]+)/);
    if (match) {
      return `https://www.youtube.com/watch?v=${match[1]}`;
    }
    return src;
  }

  getMetadata() {
    this.updateFromIframeApi();
    return {
      title: this.videoData.title || "YouTube Video",
      channel: this.videoData.author,
    };
  }

  onLoadedMetadata(callback: () => void) {
    if (this.duration > 0) {
      callback();
    } else {
      this.loadedMetadataListeners.push(callback);
    }
  }

  onDurationChange(callback: () => void) {
    this.durationChangeListeners.push(callback);
    if (this.duration > 0) {
      callback();
    }
  }

  onTimeUpdate(callback: () => void) {
    this.timeUpdateListeners.push(callback);
    if (!this.intervalId) {
      this.intervalId = setInterval(() => {
        this.updateFromIframeApi();
        for (const cb of this.timeUpdateListeners) {
          cb();
        }
      }, 1000);
    }
  }

  onRateChange(callback: () => void) {
    this.rateChangeListeners.push(callback);
  }

  removeListeners() {
    this.wantsMessages = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }
    if (this.messageListener) {
      window.removeEventListener("message", this.messageListener);
    }
    this.timeUpdateListeners = [];
    this.loadedMetadataListeners = [];
    this.durationChangeListeners = [];
    this.rateChangeListeners = [];
  }

  async getScreenshot() {
    return null;
  }
}
