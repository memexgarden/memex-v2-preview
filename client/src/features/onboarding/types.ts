import type { TaskState } from "@app/common/features/core/logic/logic";

export const CHROME_WEBSTORE_DOWNLOAD_URL =
  "https://chromewebstore.google.com/detail/memex/jafcdndekgfbdajgmkiogbjackacckdp";

export const IOS_APP_STORE_URL =
  "https://apps.apple.com/us/app/memex-go/id6759632078";

export const ANDROID_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=garden.memex.mobile";

export interface OnboardingGlobalLogicPluginState {
  refreshPathState: TaskState;
  refreshPathError: string | null;
  isActiveOnboardingPage: boolean;
  currentUrl: string | null;
}

export interface OnboardingResumeOverlayProps {
  showActivationIntro?: boolean;
  suppressProgressCard?: boolean;
  showPausedReminder?: boolean;
  portalRoot?: HTMLElement;
}
