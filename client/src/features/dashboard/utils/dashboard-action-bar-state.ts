import type { TaskState } from "@app/common/features/core/logic/logic";
import type { KindleImportSettings } from "@app/common/features/books/kindle-import";
import type { AgentPluginId } from "@/features/external-agent-handoff/ui/agent-plugin-setup/logic";
import {
  getKindleImportAttention,
  getKindleImportStatusState,
} from "../action-bar/kindle-import-status";

export interface DashboardActionBarState {
  hoveredMode: "search" | "ask" | null;
  isSavePageButtonHovered: boolean;
  isAddContentOpen: boolean;
  isAddContentMenuOpen: boolean;
  isHelpChatOpen: boolean;
  helpChatState: TaskState;
  helpChatError: string | null;
  addContentText: string;
  addContentSelectedTagIds: string[];
  isDownloadMenuOpen: boolean;
  hasDownloadMenuMounted: boolean;
  isThemeSelectorOpen: boolean;
  hasThemeSelectorMounted: boolean;
  activeAgentPluginSetup: AgentPluginId | null;
  isProfileMenuOpen: boolean;
  hasProfileMenuMounted: boolean;
  /** The resolved account avatar src whose image finished loading or failed; until it matches the current src, the account slot shows its skeleton. */
  accountAvatarSettledSrc: string | null;
  kindleImportNeedsAttention: boolean;
  kindleImportAttentionMessage: string | null;
  kindleImportAttentionKind: "reauth" | "unreachable" | null;
  kindleImportAlertDismissed: boolean;
  kindleImportAlertKey: string | null;
  isKindleInstallOverlayOpen: boolean;
  isKindleImportStartingOverlayOpen: boolean;
  kindleImportStartError: string | null;
  kindleImportStartState: TaskState;
  kindleImportStatusState: TaskState;
  kindleImportStatusError: string | null;
  requestKindleImportSyncState: TaskState;
  requestKindleImportSyncError: string | null;
  isKindleImportConfigured: boolean;
  isKindleImportSyncing: boolean;
  kindleImportLastSyncAt: string | null;
  kindleImportMarketplaceDomain: string | null;
  kindleImportSyncsPerDay: number | null;
  isAutoTaggingManagerOpen: boolean;
}

type KindleImportSettingsState = Pick<
  DashboardActionBarState,
  | "isKindleImportConfigured"
  | "isKindleImportSyncing"
  | "kindleImportLastSyncAt"
  | "kindleImportMarketplaceDomain"
  | "kindleImportSyncsPerDay"
  | "kindleImportNeedsAttention"
  | "kindleImportAttentionMessage"
  | "kindleImportAttentionKind"
  | "kindleImportAlertDismissed"
  | "kindleImportAlertKey"
>;

/**
 * The Kindle import status and alert of `settings`. An alert that the user
 * dismissed stays dismissed while its problem stays the same.
 */
export function getKindleImportSettingsState(params: {
  settings: KindleImportSettings | null;
  fallback?: {
    isSyncing?: boolean;
    lastError?: string | null;
    needsReauth?: boolean;
  };
  current: Pick<
    DashboardActionBarState,
    "kindleImportAlertKey" | "kindleImportAlertDismissed"
  >;
}): KindleImportSettingsState {
  const { settings, fallback, current } = params;
  const attention = getKindleImportAttention(settings, fallback);
  const statusState = getKindleImportStatusState(settings, fallback);
  if (!attention) {
    return {
      ...statusState,
      kindleImportNeedsAttention: false,
      kindleImportAttentionMessage: null,
      kindleImportAttentionKind: null,
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: null,
    };
  }

  const alertKey = `${attention.kind}:${attention.message}`;
  return {
    ...statusState,
    kindleImportNeedsAttention: true,
    kindleImportAttentionMessage: attention.message,
    kindleImportAttentionKind: attention.kind,
    kindleImportAlertDismissed:
      current.kindleImportAlertKey === alertKey
        ? current.kindleImportAlertDismissed
        : false,
    kindleImportAlertKey: alertKey,
  };
}

/** The state of a new action bar with the user's Kindle import settings. */
export function getInitialDashboardActionBarState(
  kindleSettings: KindleImportSettings | null,
): DashboardActionBarState {
  return {
    hoveredMode: null,
    isSavePageButtonHovered: false,
    isAddContentOpen: false,
    isAddContentMenuOpen: false,
    isHelpChatOpen: false,
    helpChatState: "pristine",
    helpChatError: null,
    addContentText: "",
    addContentSelectedTagIds: [],
    isDownloadMenuOpen: false,
    hasDownloadMenuMounted: false,
    isThemeSelectorOpen: false,
    hasThemeSelectorMounted: false,
    activeAgentPluginSetup: null,
    isProfileMenuOpen: false,
    hasProfileMenuMounted: false,
    accountAvatarSettledSrc: null,
    isKindleInstallOverlayOpen: false,
    isKindleImportStartingOverlayOpen: false,
    kindleImportStartError: null,
    kindleImportStartState: "pristine",
    kindleImportStatusState: "pristine",
    kindleImportStatusError: null,
    requestKindleImportSyncState: "pristine",
    requestKindleImportSyncError: null,
    ...getKindleImportSettingsState({
      settings: kindleSettings,
      current: {
        kindleImportAlertKey: null,
        kindleImportAlertDismissed: false,
      },
    }),
    isAutoTaggingManagerOpen: false,
  };
}
