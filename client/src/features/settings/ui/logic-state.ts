import type {
  XSyncImportEstimate,
  XSyncStatus,
} from "@app/common/features/x-sync/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { SensitiveSettingHints } from "@/features/settings/logic/types";
import type { MobileRestorePurchaseBridgeResult } from "@/features/entitlements/types";
import type { XDeveloperCredentialStatus } from "@app/common/features/twitter/types";
import type {
  UserProfileSocialLinks,
  UserSettings,
} from "@app/common/features/users/types";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import type {
  AiRuntimeTaskKind,
  AiRuntimeTaskPreference,
} from "@app/common/features/ai-runtime/services/types";
import type { MemexHandleValidationResult } from "@/features/core/utils/memex-handle-profile-edit";
import type { ProfileEditSnapshot } from "../utils/settings-profile-edit";

export interface SettingsLogicState {
  instanceAdminAccess: boolean | null;
  instanceAdminAccessError: boolean;
  loadSettingsState: TaskState;
  loadSettingsError: string | null;
  settingsMutationState: TaskState;
  settingsMutationError: string | null;
  billingPortalState: TaskState;
  billingPortalError: string | null;
  aiProviderConnectedState: TaskState;
  aiProviderConnectedError: string | null;
  removeAiRuntimeConnectionState: TaskState;
  removeAiRuntimeConnectionError: string | null;
  updateAiRuntimeTaskPreferenceState: TaskState;
  updateAiRuntimeTaskPreferenceError: string | null;
  xDeveloperCredentialStatusState: TaskState;
  xDeveloperCredentialStatusError: string | null;
  profileActionState: TaskState;
  profileActionError: string | null;
  profileEditLoadState: TaskState;
  profileEditLoadError: string | null;
  searchQuery: string;
  searchLinkQuery: string | null;
  showDeleteAccountConfirmation: boolean;
  deleteAccountConfirmationText: string;
  deleteAccountState: TaskState;
  deleteAccountError: string | null;
  uninstallExtensionState: TaskState;
  generateMcpApiKeyState: TaskState;
  generateMcpApiKeyError: string | null;
  updateOpenRouterKeyState: TaskState;
  updateOpenRouterKeyError: string | null;
  updateXDeveloperCredentialsState: TaskState;
  updateXDeveloperCredentialsError: string | null;
  updateMasterPromptState: TaskState;
  updateMasterPromptError: string | null;
  restorePurchaseState: TaskState;
  restorePurchaseError: string | null;
  kindleManualSyncState: TaskState;
  entitlementsRefreshState: TaskState;
  entitlementsRefreshError: string | null;
  updateUserProfileState: TaskState;
  updateUserProfileError: string | null;
  uploadUserAvatarState: TaskState;
  uploadUserAvatarError: string | null;
  uploadUserBannerState: TaskState;
  uploadUserBannerError: string | null;
  fetchXProfileState: TaskState;
  fetchXProfileError: string | null;
  unlinkXProfileState: TaskState;
  unlinkXProfileError: string | null;
  restorePurchaseResult: MobileRestorePurchaseBridgeResult | null;
  kindleManualSyncError: string | null;
  kindleManualSyncNotice: string | null;
  openRouterKeyError: string | null;
  xDeveloperCredentialStatus: XDeveloperCredentialStatus | null;
  xDeveloperCredentialError: string | null;
  xSyncState: TaskState;
  xSyncStatus: XSyncStatus | null;
  xSyncEstimate: XSyncImportEstimate | null;
  xSyncError: string | null;
  editDisplayName: string;
  editBio: string;
  editMemexHandle: string;
  editTwitterHandle: string;
  editSocialLinks: UserProfileSocialLinks;
  savedEditOtherSocialLinkCount: number;
  memexHandleValidation: MemexHandleValidationResult;
  profileEditSnapshot: ProfileEditSnapshot | null;
  profileEditError: string | null;
  avatarRefreshKey: number;
  bannerRefreshKey: number;
  showSavedMessage: boolean;
  settingsForSettingsRoute?: UserSettings;
  sensitiveSettingHints: SensitiveSettingHints | null;
  /** The full MCP API key, kept only after generating it in this session. */
  revealedMcpApiKey: string | null;
  aiRuntimePreferences: Partial<
    Record<AiRuntimeTaskKind, AiRuntimeTaskPreference | null>
  >;
  aiProviderConnectionDialog: {
    defaultProvider?: AiRuntimeProvider;
    mode: "connection-required" | "connection-failed";
  } | null;
  aiRuntimeValidatingConnections: Record<string, boolean>;
  /** The failed check or removal of a linked account, by connection. */
  aiConnectionErrors: Record<string, string>;
  aiRuntimeState: TaskState;
  aiRuntimeError: string | null;
}
