import { useEffect } from "react";
import { getTweetIdFromUrl } from "@app/common/utils/url-utils/twitter-url";
import { findCurrentSocialPostVideoElement } from "@/features/media-transcription/utils/social-post-video";
import { findCurrentTweetVideoElement } from "@/features/media-transcription/utils/current-tweet-video";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const useCurrentPostVideoPresence = ({
  currentUrl,
  isTranscribedSocialPost,
  viewLogic,
}: {
  currentUrl: string;
  isTranscribedSocialPost: boolean;
  viewLogic: SidebarViewPlugin;
}) => {
  // Effect: MutationObserver and animation frame on the host page that track whether the current post shows a video.
  useEffect(() => {
    const isTweet = getTweetIdFromUrl(currentUrl) != null;
    if (!isTweet && !isTranscribedSocialPost) {
      viewLogic.setCurrentPostHasVideo(false);
      return;
    }
    const findCurrentPostVideoElement = isTweet
      ? findCurrentTweetVideoElement
      : findCurrentSocialPostVideoElement;

    let animationFrameId: number | null = null;
    const updateCurrentPostVideoPresence = () => {
      if (animationFrameId != null) {
        cancelAnimationFrame(animationFrameId);
      }
      animationFrameId = requestAnimationFrame(() => {
        animationFrameId = null;
        viewLogic.setCurrentPostHasVideo(
          findCurrentPostVideoElement({
            document,
            pageUrl: currentUrl,
          }) != null,
        );
      });
    };
    const observer = new MutationObserver(updateCurrentPostVideoPresence);

    updateCurrentPostVideoPresence();
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    return () => {
      observer.disconnect();
      if (animationFrameId != null) {
        cancelAnimationFrame(animationFrameId);
      }
    };
  }, [currentUrl, isTranscribedSocialPost, viewLogic]);
};
