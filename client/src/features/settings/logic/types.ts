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
      /** The list of AI connections could not be read, so it can be old. */
      hasOldConnections?: boolean;
    };
/**
 * The account that the caller shows. The session changes before the page does,
 * so a write fails when another account is signed in.
 */
export interface ExpectedAccount {
  expectedUserId?: string;
}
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
  updateSettings(
    settings: UserSettings,
    options?: ExpectedAccount,
  ): Promise<UserSettings>;
  updateSettingsForSettingsRoute(
    settings: UserSettings,
    options?: ExpectedAccount,
  ): Promise<UserSettings>;
  updateActionRibbonOrder(
    order: ActionRibbonItemId[],
    options?: ExpectedAccount,
  ): Promise<UserSettings>;
  saveOpenRouterApiKey(
    openRouterApiKey: string,
    options?: ExpectedAccount,
  ): Promise<UserSettings>;
  removeOpenRouterApiKey(options?: ExpectedAccount): Promise<UserSettings>;
  manageXSync(
    input: ManageXSyncInput,
    options?: ExpectedAccount,
    rpcOptions?: RpcCallOptions,
  ): Promise<ManageXSyncOutput>;
  getXDeveloperCredentialStatus(): Promise<XDeveloperCredentialStatus>;
  saveXDeveloperCredentials(
    credentials: XDeveloperCredentialInput,
    options?: ExpectedAccount,
  ): Promise<XDeveloperCredentialStatus>;
  removeXDeveloperCredentials(
    options?: ExpectedAccount,
  ): Promise<XDeveloperCredentialStatus>;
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
  generateMcpApiKey(options?: ExpectedAccount): Promise<{ apiKey: string }>;
  /** Masked versions of the stored secrets that settings never carries. */
  getSensitiveSettingHints(): Promise<SensitiveSettingHints>;
  /** The full MCP API key, which onboarding shows so the user can copy it. */
  getMcpApiKey(): Promise<{ apiKey: string | null }>;
  /** Records the first time the signed-in user opened the Memex mobile app. */
  markMobileAppSeen(options?: ExpectedAccount): Promise<void>;
  uninstallSelf(): Promise<void>;
  clearLocalAuthToken(): Promise<void>;
  setLocalSetting(key: string, value: unknown): Promise<void>;
  getLocalSetting(key: string): Promise<unknown>;
}
export interface SettingsBackgroundState {}
