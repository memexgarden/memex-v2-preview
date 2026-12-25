import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { ExtDependencies } from "@/features/core/live/types";
import type { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import type { RemotelyCallableInterface } from "@/features/core/utils/rpc/types";
import type { RpcTransport } from "@/features/web-extension-rpc/types";

import type { SettingsGlobalPluginInterface } from "@/features/settings/types";
import type { TagsGlobalPluginInterface } from "@/features/tag-picker/types";
import type { ViewsGlobalPluginInterface } from "@/features/views/types";
import type { AutoTaggingGlobalPluginInterface } from "@/features/auto-tagging/types";
import type { HighlightAnchoringGlobalPluginInterface } from "@/features/annotations/types";
import type { OnboardingGlobalPluginInterface } from "@/features/onboarding/types";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import type { CreateGlobalUIPluginFactories } from "./global-ui-plugin-host";

/** The types that BaseGlobalUILogic and its parts share. */

export interface ExtUIDependencies extends ExtDependencies {
  rpcTransport: RpcTransport;
  /** Makes the global plugins when the Logic is constructed. */
  createPluginFactories: CreateGlobalUIPluginFactories;
  /**
   * The mobile page helper on a third-party page: no session and no
   * background of its own. It skips the global and page loads, gets its
   * state pushed from the sidebar view through the page helper bridge
   * and leaves the checks of the credits and the account to the sidebar view
   * and the server.
   */
  pageHelperMode?: boolean;
}

export interface ExtUIProps {
  initialTheme?: "light" | "dark";
  initialThemePreference?: UIThemePreference;
  /**
   * True when the caller supplies the preference in `initialThemePreference`
   * (read once from storage, or set by the host), so the Logic does not
   * read the stored one.
   */
  skipStoredThemePreferenceRead?: boolean;
  isTutorialDomain?: boolean;
  disableSystemThemeDetection?: boolean;
  /**
   * True on the dashboard search route so the 278 KB boot bundle and library
   * resources wait until the initial search stream completes (or an earlier
   * user interaction requests them).
   */
  deferBootBundleUntilSearchSettled?: boolean;
}

export type EnsureCreditsResult =
  | {
      allowed: true;
      reason: "has-credits" | "upgraded";
      upgradeResult?: UpgradeFlowResult;
    }
  | {
      allowed: false;
      reason: "opened-pricing" | "cancelled" | "error";
      upgradeResult?: UpgradeFlowResult;
    };

export interface ExtUIRemoteInterface<
  EventType,
> extends RemotelyCallableInterface<EventType> {}

export interface ExtUIPlugins extends Record<string, LogicPluginLifecycle> {
  settings: SettingsGlobalPluginInterface;
  tags: TagsGlobalPluginInterface;
  views: ViewsGlobalPluginInterface;
  autoTagging: AutoTaggingGlobalPluginInterface;
  highlightAnchoring: HighlightAnchoringGlobalPluginInterface;
  onboarding: OnboardingGlobalPluginInterface;
  /** The writes of PDF and page highlights. They can outlive their viewer. */
  highlightSaves: KeyedSavesPlugin;
}
