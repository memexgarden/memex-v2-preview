import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { ExtDependencies } from "@/types";
import type { RemotelyCallableInterface } from "@/features/web-extension-rpc/stateful-logic/types";
import type { RpcTransport } from "@/features/web-extension-rpc/types";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/cloud-functions/types";
import type { ContentType } from "@app/common/features/page-interactions/types";
import type { SettingsGlobalLogicPlugin } from "@/features/settings/logic-plugin";
import type { TagsGlobalLogicPlugin } from "@/features/tag-picker/logic-plugin";
import type { ViewsGlobalLogicPlugin } from "@/features/views/logic-plugin";
import type { AutoTaggingGlobalLogicPlugin } from "@/features/auto-tagging/logic-plugin";
import type { HighlightAnchoringGlobalLogicPlugin } from "@/features/annotations/global-logic-plugin";
import type { OnboardingGlobalLogicPlugin } from "@/features/onboarding/logic-plugin";
import type { UpgradeFlowResult } from "@/features/entitlements/types";
import type { UIThemePreference } from "@/utils/ui-theme-bootstrap";

/** The types that BaseGlobalUILogic and its parts share. */

export interface PendingSearchEntry {
  url: string;
  loadState: TaskState;
  errorMessage?: string;
  contentType?: ContentType;
  tagIds?: string[];
  createdAt?: number;
  failedUrlInboxEntryId?: string;
}

export type SaveContentBulkImportProgressListItem = {
  processingRequestId: string;
  url: string;
  status: SaveContentBulkImportProgressItem["status"];
  contentEntityId?: string;
  error?: string;
  entityFetched?: boolean;
};

export type SaveContentBulkImportProgressTrigger = "add-content" | "search-bar";

export type SaveContentBulkImportProgressJob = {
  id: string;
  trigger: SaveContentBulkImportProgressTrigger;
  items: SaveContentBulkImportProgressListItem[];
  tagIds: string[];
  isExpanded: boolean;
  pollState: TaskState;
  errorMessage?: string;
  createdAt: number;
};

export type SaveContentBulkImportProgressState = {
  jobs: SaveContentBulkImportProgressJob[];
};

export interface ExtUIDependencies extends ExtDependencies {
  rpcTransport: RpcTransport;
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
  settings: SettingsGlobalLogicPlugin;
  tags: TagsGlobalLogicPlugin;
  views: ViewsGlobalLogicPlugin;
  autoTagging: AutoTaggingGlobalLogicPlugin;
  highlightAnchoring: HighlightAnchoringGlobalLogicPlugin;
  onboarding: OnboardingGlobalLogicPlugin;
}
