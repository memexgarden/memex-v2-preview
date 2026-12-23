import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";

export const CHROME_WEBSTORE_DOWNLOAD_URL =
  "https://chromewebstore.google.com/detail/memex/jafcdndekgfbdajgmkiogbjackacckdp";

export const IOS_APP_STORE_URL =
  "https://apps.apple.com/us/app/memex-go/id6759632078";

export const ANDROID_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=garden.memex.mobile";

export interface OnboardingGlobalLogicPluginState {
  pollingState: TaskState;
  pollingError: string | null;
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

/** The onboarding plugin of the global UI Logic, as other features use it. */
export interface OnboardingGlobalPluginInterface
  extends
    LogicPluginLifecycle,
    LogicStateStore<OnboardingGlobalLogicPluginState> {
  applyViewerBridgeSnapshot(
    update: Partial<OnboardingGlobalLogicPluginState>,
  ): void;
  /** Re-evaluates the current page after the signed-in user's onboarding state changed. */
  refreshForCurrentPage(): Promise<void>;
}
