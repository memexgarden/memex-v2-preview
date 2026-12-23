import { isLikelyHlsUrl } from "./hls-media-playlist.mjs";

export function inferUploadedMediaInputFormatHint(media) {
  const mimeType = media.mimeType.toLowerCase();
  if (mimeType.includes("audio/mp4") || mimeType.includes("video/mp4")) {
    return "m4a";
  }

  const fileName = media.fileName?.toLowerCase() ?? "";
  if (
    fileName.endsWith(".m4a") ||
    fileName.endsWith(".mp4") ||
    fileName.endsWith(".m4v") ||
    fileName.endsWith(".mov")
  ) {
    return "m4a";
  }
  if (fileName.endsWith(".wav") || mimeType.includes("wav")) {
    return "wav";
  }

  return null;
}

function isCopySafeDirectMediaMimeType(mediaMimeType) {
  const normalized = String(mediaMimeType ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) {
    return false;
  }

  return (
    normalized.includes("audio/mp4") ||
    normalized.includes("video/mp4") ||
    normalized.includes("audio/x-m4a") ||
    normalized.includes("audio/aac") ||
    normalized.includes("audio/mp4a")
  );
}

export function shouldForceTranscodeDirectMedia({
  mediaMimeType = null,
  mediaUrl,
}) {
  if (isLikelyHlsUrl(mediaUrl)) {
    return false;
  }

  if (typeof mediaMimeType !== "string" || !mediaMimeType.trim()) {
    return false;
  }

  return !isCopySafeDirectMediaMimeType(mediaMimeType);
}

export function inferSourceTypeFromMediaUrl(mediaUrl) {
  return isLikelyHlsUrl(mediaUrl) ? "twitter_hls_audio" : "mp4_stream";
}
