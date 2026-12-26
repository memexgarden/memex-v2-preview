import type { GlobalReader } from "@/features/core/logic/global-reader";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type {
  FeatureFlagsConfig,
  KeyboardShortcut,
  ShortcutActionId,
  SidebarModeLocalConfig,
  UserSettings,
} from "@app/common/features/users/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import type { XSyncStatus } from "@app/common/features/x-sync/types";

export interface SettingsGlobalLogicPluginState {
  settings?: UserSettings;
  xSyncStatus?: XSyncSettingsStatus;
  settingsLoadState: TaskState;
  settingsLoadError: string | null;
  aiProviderConnectionsLoadState: TaskState;
  aiProviderConnectionsLoadError: string | null;
  settingsMutationState: TaskState;
  settingsMutationError: string | null;
}

export type ScrollbarPreferenceReader = LogicStateStore<{
  settings?: Pick<UserSettings, "hideScrollbars">;
}>;

export type XSyncSettingsStatus =
  | { state: "loaded"; userId: string; status: XSyncStatus }
  | { state: "signed-out" }
  | { state: "error" };

export type SettingsReader = GlobalReader<
  SettingsGlobalLogicPluginState,
  never
>;

export interface SettingsComponentHandle {
  hasUnsavedEdits(): boolean;
  saveUnsavedEdits(): Promise<boolean>;
}

export const AI_RUNTIME_PROVIDER_LABELS: Record<
  AiProviderConnectionSummary["provider"],
  string
> = {
  codex: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
  muse: "Muse Code",
  kimi: "Kimi",
  qwen: "Qwen",
  openrouter: "OpenRouter",
};

/** The settings plugin of the global UI Logic, as other features use it. */
export interface SettingsGlobalPluginInterface
  extends
    LogicPluginLifecycle,
    LogicStateStore<SettingsGlobalLogicPluginState> {
  readonly reader: SettingsReader;
  applyViewerBridgeSnapshot(
    update: Partial<SettingsGlobalLogicPluginState>,
  ): void;
  loadXSyncStatus(): Promise<void>;
  loadSettings(): Promise<void>;
  refreshDeferredSettings(): Promise<void>;
  syncFromUserProfile(
    user: ExtGlobalUIState["user"] | null,
    fetchedSettings?: UserSettings | null,
  ): Promise<void>;
  /**
   * The settings on the page, when they belong to this account. A component
   * passes the state it shows, or the React Compiler keeps the first answer.
   */
  getSettingsOf(
    userId: string | undefined,
    state?: SettingsGlobalLogicPluginState,
  ): UserSettings | undefined;
  updateSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void>;
  loadMissingProviderRuntimeModels(): Promise<void>;
  updateFeatureFlagConfig(config: FeatureFlagsConfig): Promise<void>;
  updateShortcutActionConfig(
    actionId: ShortcutActionId,
    config: { enabled: boolean; shortcut: KeyboardShortcut },
  ): Promise<void>;
  refreshShortcutBindings(): void;
  updateHighlightColorsConfig(config: {
    defaultColor?: number;
    colorId?: string;
    colorValue?: string;
  }): Promise<void>;
  updateSidebarModeLocalConfig(
    config: Partial<SidebarModeLocalConfig>,
  ): Promise<void>;
  updateSidebarTriggerPosition(position: "top" | "bottom"): Promise<void>;
  updateSidebarTriggerSize(size: "small" | "medium" | "large"): Promise<void>;
  updateHighlightDefaultColorLocal(defaultColor: number): Promise<void>;
}
