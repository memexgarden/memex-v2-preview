import { getTweetUrlFromElement } from "@/features/social-media/utils/extract-twitter-metadata";
import { getTweetIdFromUrl } from "@app/common/features/social-media/utils/twitter-url";

export function findCurrentTweetVideoElement(params: {
  document: Document;
  pageUrl: string;
}): HTMLVideoElement | null {
  const pageTweetId = getTweetIdFromUrl(params.pageUrl);
  if (!pageTweetId) {
    return null;
  }

  const tweetVideos = Array.from(
    params.document.querySelectorAll<HTMLVideoElement>("article video"),
  );

  for (const video of tweetVideos) {
    const videoTweetUrl = getTweetUrlFromElement(video);
    if (videoTweetUrl && getTweetIdFromUrl(videoTweetUrl) === pageTweetId) {
      return video;
    }
  }

  // X does not always render a status link inside the tweet article. On an
  // opened tweet page, the article video is still the current tweet's video.
  return tweetVideos[0] ?? null;
}
