import type { TaskState } from "@app/common/features/core/logic/logic";
import type { OnboardingCardAnchorPosition } from "../utils/card-anchor-position";
import type { TutorialStepId } from "../utils/tutorial-pages";

export interface OnboardingResumeOverlayLogicState {
  pauseState: TaskState;
  pauseError: string | null;
  resumeState: TaskState;
  resumeError: string | null;
  finishState: TaskState;
  finishError: string | null;
  nextState: TaskState;
  nextError: string | null;
  searchSubstepState: TaskState;
  searchSubstepError: string | null;
  completeState: TaskState;
  completeError: string | null;
  pausedOverride: boolean | null;
  preferredStepId: TutorialStepId | null;
  // The search step is shown one substep per card; null follows the first unfinished one.
  viewedSearchSubstepIndex: number | null;
  isCloseMenuOpen: boolean;
  isActivationIntroSequenceActive: boolean;
  youtubeSummarizeAnchor: OnboardingCardAnchorPosition | null;
  dashboardSearchAnchor: OnboardingCardAnchorPosition | null;
  closeButtonElement: HTMLButtonElement | null;
}

export function createResumeOverlayState(
  isActivationIntroSequenceActive: boolean,
): OnboardingResumeOverlayLogicState {
  return {
    pauseState: "pristine",
    pauseError: null,
    resumeState: "pristine",
    resumeError: null,
    finishState: "pristine",
    finishError: null,
    nextState: "pristine",
    nextError: null,
    searchSubstepState: "pristine",
    searchSubstepError: null,
    completeState: "pristine",
    completeError: null,
    pausedOverride: null,
    preferredStepId: null,
    viewedSearchSubstepIndex: null,
    isCloseMenuOpen: false,
    isActivationIntroSequenceActive,
    youtubeSummarizeAnchor: null,
    dashboardSearchAnchor: null,
    closeButtonElement: null,
  };
}
