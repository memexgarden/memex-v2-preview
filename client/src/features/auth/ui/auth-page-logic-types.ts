import type { ConnectInstanceApprovalBackgroundRemoteInterface } from "@/features/auth/logic/connect-instance-approval-background-logic";
import type { SupportedMobileOAuthProvider } from "@app/common/features/auth/types";
import type { SubscriptionLoginFactories } from "@/features/auth/services/types";
import type { AuthSuccessPayload } from "@/features/auth/ui/logic-types";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import type { ThemePreferenceReader } from "@/features/ui-theme/types";
import type {
  ExtUIContextType,
  ExtUIEvent,
} from "@/features/core/live/ui/types";
import type { TaskState } from "@app/common/features/core/logic/logic";

export type PendingMobileOAuthRequest = {
  requestId: string;
  providerId: SupportedMobileOAuthProvider;
  resolve: (result: AuthSuccessPayload) => void;
  reject: (error: Error) => void;
};

export interface AuthPageLogicDependencies<
  T = ExtUIEvent,
> extends ExtUIContextType {
  subscriptionLogins: SubscriptionLoginFactories;
  closeDelayMs?: number;
  onSuccess?: (params?: AuthSuccessPayload) => void;
  skipTutorialRedirect?: boolean;
  disableSuccessState?: boolean;
  title?: string;
  oauthRedirectTo?: string;
  embedded?: boolean;
  logoSrc?: string;
  logoShape?: "default" | "avatar";
  /** Only the web app's connect page has one. */
  connectInstanceApproval?: ConnectInstanceApprovalBackgroundRemoteInterface;
}

export interface AuthPageLogicState {
  themePreference: UIThemePreference;
  supportChatState: TaskState;
  supportChatError: string | null;
  startHostedPopupState: TaskState;
  startHostedPopupError: string | null;
}

export type AuthPageRuntimeDependencies = Pick<
  AuthPageLogicDependencies,
  "services" | "bgModules" | "storage" | "subscriptionLogins"
> & {
  themePreference: ThemePreferenceReader;
  initialInputs: Omit<
    AuthPageLogicDependencies,
    | "services"
    | "globalLogic"
    | "bgModules"
    | "storage"
    | "globalState"
    | "subscriptionLogins"
  >;
};
