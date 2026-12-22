import type { ReaderSidebarContent } from "../types";

export function getReaderContentKey(
  content: ReaderSidebarContent | null,
): string | null {
  if (content == null) {
    return null;
  }

  if (content.type === "youtube-transcript") {
    return `${content.type}:${content.videoId}`;
  }

  if (
    content.type === "twitter-video-transcript" ||
    content.type === "social-video-transcript"
  ) {
    return `${content.type}:${content.sourceUrl}`;
  }

  return `${content.type}:${content.sourceUrl ?? content.title ?? content.text.slice(0, 80)}`;
}
