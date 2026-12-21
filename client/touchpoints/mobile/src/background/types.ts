import type { AuthBackgroundRemoteInterface } from "~/features/auth/logic/auth-background-logic";
import type { GlobalUIBackgroundRemoteInterface } from "~/features/global-ui-state/logic/global-ui-background-logic";
import type { MobileContentScriptBackgroundRemoteInterface } from "~/features/mobile-content-script-cache/logic/mobile-content-script-background-logic";
import type { WelcomeBackgroundRemoteInterface } from "~/features/welcome/logic/welcome-background-logic";
import type { SavedPageBackgroundRemoteInterface } from "~/features/welcome/logic/saved-page-background-logic";
import type { LinkSaveQueueRemoteInterface } from "~/features/welcome/logic/link-save-queue-background-logic";
import type { MobileInstanceBackgroundRemoteInterface } from "~/features/welcome/logic/mobile-instance-background-logic";

export interface Background {
  linkSaveQueue: LinkSaveQueueRemoteInterface;
  savedPage: SavedPageBackgroundRemoteInterface;
  auth: AuthBackgroundRemoteInterface;
  globalUI: GlobalUIBackgroundRemoteInterface;
  mobileContentScriptCache: MobileContentScriptBackgroundRemoteInterface;
  welcome: WelcomeBackgroundRemoteInterface;
  /** Absent where setup runs without an instance selection (test setups). */
  mobileInstance?: MobileInstanceBackgroundRemoteInterface;
}
