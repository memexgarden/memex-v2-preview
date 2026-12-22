import { isYoutubeHost } from "../services/ordered-native-videos";
import { syncYoutubeSessionPlaybackRate } from "../services/youtube-session-playback-rate";
import type { VideoPlayer } from "../types";

export class NativeVideoPlayer implements VideoPlayer {
  private listeners: { type: string; callback: () => void }[] = [];

  constructor(private video: HTMLVideoElement) {}

  isConnected() {
    return this.video.isConnected;
  }

  getDuration() {
    return this.video.duration || 0;
  }

  getCurrentTime() {
    return this.video.currentTime || 0;
  }

  setCurrentTime(time: number) {
    this.video.currentTime = time;
  }

  getPlaybackRate() {
    return Number.isFinite(this.video.playbackRate) &&
      this.video.playbackRate > 0
      ? this.video.playbackRate
      : 1;
  }

  setPlaybackRate(rate: number) {
    this.video.defaultPlaybackRate = rate;
    this.video.playbackRate = rate;
    if (isYoutubeHost()) {
      syncYoutubeSessionPlaybackRate(rate);
    }
  }

  setDefaultPlaybackRate(rate: number) {
    this.video.defaultPlaybackRate = rate;
  }

  getVideoUrl() {
    if (isYoutubeHost()) {
      const url = new URL(window.location.href);
      const v = url.searchParams.get("v");
      if (v) return `https://www.youtube.com/watch?v=${v}`;
    }
    return window.location.href;
  }

  getMetadata() {
    let title = document.title;
    let channel: string | undefined;

    if (isYoutubeHost()) {
      const titleEl = document.querySelector(
        "h1.ytd-video-primary-info-renderer",
      );
      if (titleEl) title = (titleEl as HTMLElement).innerText;

      const channelEl = document.querySelector("#owner-name a");
      if (channelEl) channel = (channelEl as HTMLElement).innerText;
    }

    return { title, channel };
  }

  onLoadedMetadata(callback: () => void) {
    if (this.video.readyState >= 1) {
      callback();
    }
    this.video.addEventListener("loadedmetadata", callback);
    this.listeners.push({ type: "loadedmetadata", callback });
  }

  onDurationChange(callback: () => void) {
    if (this.video.duration && !isNaN(this.video.duration)) {
      callback();
    }
    this.video.addEventListener("durationchange", callback);
    this.listeners.push({ type: "durationchange", callback });
  }

  onTimeUpdate(callback: () => void) {
    this.video.addEventListener("timeupdate", callback);
    this.listeners.push({ type: "timeupdate", callback });
  }

  onRateChange(callback: () => void) {
    this.video.addEventListener("ratechange", callback);
    this.listeners.push({ type: "ratechange", callback });
  }

  removeListeners() {
    for (const { type, callback } of this.listeners) {
      this.video.removeEventListener(type, callback);
    }
    this.listeners = [];
  }

  async getScreenshot() {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = this.video.videoWidth || this.video.offsetWidth;
      canvas.height = this.video.videoHeight || this.video.offsetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg");
      const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!matches) return null;
      return { mimeType: matches[1], base64: matches[2] };
    } catch (e) {
      console.error("Failed to take video screenshot", e);
      return null;
    }
  }
}
