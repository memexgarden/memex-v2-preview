import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import { isYoutubeUrl } from "../../utils/sidebar-url";
import { useCurrentPostVideoPresence } from "./use-current-post-video-presence";
import {
  useActivationIntroPointerMove,
  useRibbonOutsideMouseDown,
} from "./use-sidebar-ribbon-pointer-effects";
import {
  isSocialVideoPostUrl,
  isTranscribedSocialVideoPostType,
} from "@/features/social-media/utils/social-post-video";
import type { ReaderSidebarContent } from "@/features/reader-sidebar/types";

export const useSidebarTranscriptAndPointerEffects = (
  page: SidebarPageContext,
  logics: SidebarLogicAndSettings,
) => {
  const { currentContentEntity, useMobileActionBarLayout } = page;
  const {
    logic,
    state,
    triggerPosition,
    triggerSize,
    currentUrl,
    isFirstContentStepPage,
    shouldShowActivationIntro,
    viewLogic,
    hasDismissedActivationIntro,
    currentPostHasVideo,
    ribbonRef,
  } = logics;

  const isTranscribedSocialPost =
    isTranscribedSocialVideoPostType(currentContentEntity?.type) &&
    isSocialVideoPostUrl(currentUrl);
  useCurrentPostVideoPresence({
    currentUrl,
    isTranscribedSocialPost,
    viewLogic,
  });

  const shouldShowTranscriptAction =
    currentContentEntity?.type === "youtube" ||
    currentContentEntity?.type === "youtubeShorts" ||
    currentPostHasVideo ||
    isYoutubeUrl(currentUrl);
  const transcriptReaderContent: ReaderSidebarContent | undefined =
    currentPostHasVideo
      ? {
          type: isTranscribedSocialPost
            ? "social-video-transcript"
            : "twitter-video-transcript",
          sourceUrl: currentUrl,
          title:
            currentContentEntity && "title" in currentContentEntity
              ? (currentContentEntity.title ?? undefined)
              : undefined,
        }
      : undefined;

  useActivationIntroPointerMove({
    viewLogic,
    hasDismissedActivationIntro,
    shouldShowActivationIntro,
    triggerPosition,
    triggerSize,
    useMobileActionBarLayout,
  });

  useRibbonOutsideMouseDown({
    logic,
    ribbonRef,
    isTagPickerOpen: state.isTagPickerOpen,
    mode: state.mode,
    useMobileActionBarLayout,
  });

  const shouldSuppressActivationProgressCard =
    shouldShowActivationIntro &&
    isFirstContentStepPage &&
    !hasDismissedActivationIntro;

  return {
    shouldShowTranscriptAction,
    transcriptReaderContent,
    shouldSuppressActivationProgressCard,
  };
};

export type SidebarTranscriptAndPointerEffects = ReturnType<
  typeof useSidebarTranscriptAndPointerEffects
>;
