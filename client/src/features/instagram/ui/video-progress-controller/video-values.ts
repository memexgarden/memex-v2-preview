export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 4;

export function getFiniteDuration(video: HTMLVideoElement): number | null {
  return Number.isFinite(video.duration) && video.duration > 0
    ? video.duration
    : null;
}

export function getPlaybackRate(video: HTMLVideoElement): number {
  return Number.isFinite(video.playbackRate)
    ? clamp(video.playbackRate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE)
    : 1;
}

export function getVolume(video: HTMLVideoElement): number {
  return Number.isFinite(video.volume) ? clamp(video.volume, 0, 1) : 1;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function formatPlaybackRate(playbackRate: number): string {
  return Number(playbackRate.toFixed(2)).toString();
}

export function formatTime(secondsValue: number): string {
  const seconds = Number.isFinite(secondsValue)
    ? Math.max(0, Math.floor(secondsValue))
    : 0;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${remainingSeconds
      .toString()
      .padStart(2, "0")}`;
  }

  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}
