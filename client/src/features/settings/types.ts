import type { GlobalReader } from "@/features/core/logic/global-reader";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime";
import type { UserSettings } from "@app/common/features/users/types";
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
