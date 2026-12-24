import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type {
  ManageXSyncInput,
  ManageXSyncOutput,
} from "@app/common/features/x-sync/types";
import type {
  ActionRibbonItemId,
  UserSettings,
} from "@app/common/features/users/types";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
export type SettingsBackgroundEvent =
  | {
      type: "uninstall";
    }
  | {
      type: "settingsChanged";
      userId: string;
      settings: UserSettings;
    };
export interface SensitiveSettingHints {
  mcpApiKey: string | null;
}
export interface SettingsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<SettingsBackgroundEvent> {
  getSettings(): Promise<UserSettings | null>;
  refreshSettings(
    options?: { afterPending?: boolean },
    rpcOptions?: RpcCallOptions,
  ): Promise<UserSettings>;
  getSettingsForSettingsRoute(): Promise<UserSettings | null>;
  updateSettings(settings: UserSettings): Promise<UserSettings>;
  updateSettingsForSettingsRoute(settings: UserSettings): Promise<UserSettings>;
  updateActionRibbonOrder(order: ActionRibbonItemId[]): Promise<UserSettings>;
  saveOpenRouterApiKey(openRouterApiKey: string): Promise<UserSettings>;
  removeOpenRouterApiKey(): Promise<UserSettings>;
  manageXSync(input: ManageXSyncInput): Promise<ManageXSyncOutput>;
  getXDeveloperCredentialStatus(): Promise<XDeveloperCredentialStatus>;
  saveXDeveloperCredentials(
    credentials: XDeveloperCredentialInput,
  ): Promise<XDeveloperCredentialStatus>;
  removeXDeveloperCredentials(): Promise<XDeveloperCredentialStatus>;
  fetchOpenRouterModels(
    modelIds?: string[],
    options?: {
      requireTools?: boolean;
    },
    rpcOptions?: RpcCallOptions,
  ): Promise<OpenRouterModelSummary[]>;
  /** Reads the shared list from OpenRouter again, when an OpenRouter key exists. */
  refreshOpenRouterModels(): Promise<void>;
  /** Fails when `expectedUserId` is not the signed-in account, so its key stays valid. */
  generateMcpApiKey(options?: { expectedUserId: string }): Promise<{
    apiKey: string;
  }>;
  /** Masked versions of the stored secrets that settings never carries. */
  getSensitiveSettingHints(): Promise<SensitiveSettingHints>;
  /** The full MCP API key, which onboarding shows so the user can copy it. */
  getMcpApiKey(): Promise<{ apiKey: string | null }>;
  /** Records the first time the signed-in user opened the Memex mobile app. */
  markMobileAppSeen(): Promise<void>;
  uninstallSelf(): Promise<void>;
  clearLocalAuthToken(): Promise<void>;
  setLocalSetting(key: string, value: unknown): Promise<void>;
  getLocalSetting(key: string): Promise<unknown>;
}
export interface SettingsBackgroundState {}
