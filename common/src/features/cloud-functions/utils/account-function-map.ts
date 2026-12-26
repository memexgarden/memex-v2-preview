import type {
  ConnectSelfHostedInstanceInput,
  MemexServicesAccount,
} from "@app/common/features/memex-services/types";
import type {
  ManageXSyncInput,
  ManageXSyncOutput,
} from "@app/common/features/x-sync/types";
import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import type { ElevenLabsCredentialStatus } from "@app/common/features/transcription/types";
import type {
  LegacyMigrationPreflight,
  SelfServeMigrationConflict,
  SelfServeMigrationStatus,
} from "@app/common/features/user-data-migration/types";
import type {
  ResolveTwitterBotDashboardViewerInput,
  ResolveTwitterBotDashboardViewerOutput,
} from "@app/common/features/twitter-bot/types";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type {
  GetSavedCardOutput,
  ModelCreditActivity,
  ModelCreditBalance,
  OpenRouterCredentialStatus,
  AgentCreateUserInput,
  AgentCreateUserOutput,
  AvailablePlansOutput,
  CheckoutInput,
  CheckoutOutput,
  OpenCheckoutLinkInput,
  OpenCheckoutLinkOutput,
  CurrentBillingSummary,
  RestoreIOSPurchaseOutput,
  SyncMobilePurchaseOutput,
} from "@app/common/features/entitlements/types";
import type {
  GetUserProfilesByIdsInput,
  GetUserProfilesByIdsOutput,
  GetCurrentUserSettingsInput,
  GetCurrentUserSettingsOutput,
  SyncXProfileInput,
  SyncXProfileOutput,
  UnlinkXProfileInput,
  UnlinkXProfileOutput,
  UpdateUserProfileInput,
  UpdateUserProfileOutput,
  UploadUserAvatarInput,
  UploadUserAvatarOutput,
  UploadUserBannerInput,
  UploadUserBannerOutput,
} from "@app/common/features/users/handlers/types";
import type { UserSettings } from "@app/common/features/users/types";
import type {
  CompleteOnboardingInput,
  CompleteOnboardingOutput,
} from "@app/common/features/onboarding/handlers/types";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";

/** The cloud functions of an account: profile, billing, credentials and migration. */
export interface AccountFunctionMap {
  "get-user-profiles-by-ids": {
    input: GetUserProfilesByIdsInput;
    output: GetUserProfilesByIdsOutput;
  };
  "get-current-user-settings": {
    input: GetCurrentUserSettingsInput;
    output: GetCurrentUserSettingsOutput;
  };
  "update-user-profile": {
    input: UpdateUserProfileInput;
    output: UpdateUserProfileOutput;
  };
  "sync-x-profile": {
    input: SyncXProfileInput;
    output: SyncXProfileOutput;
  };
  "unlink-x-profile": {
    input: UnlinkXProfileInput;
    output: UnlinkXProfileOutput;
  };
  "upload-user-avatar": {
    input: UploadUserAvatarInput;
    output: UploadUserAvatarOutput;
  };
  "upload-user-banner": {
    input: UploadUserBannerInput;
    output: UploadUserBannerOutput;
  };
  checkout: {
    input: CheckoutInput;
    output: CheckoutOutput;
  };
  "open-checkout-link": {
    input: OpenCheckoutLinkInput;
    output: OpenCheckoutLinkOutput;
  };
  "agent-create-user": {
    input: AgentCreateUserInput;
    output: AgentCreateUserOutput;
  };
  "get-available-plans": {
    input: Record<string, never>;
    output: AvailablePlansOutput;
  };
  "get-current-billing-summary": {
    input: Record<string, never>;
    output: CurrentBillingSummary;
  };
  "create-billing-portal": {
    input: Record<string, never>;
    output: { portalUrl: string };
  };
  "get-saved-card": {
    input: Record<string, never>;
    output: GetSavedCardOutput;
  };
  "connect-self-hosted-instance": {
    input: ConnectSelfHostedInstanceInput;
    output: MemexServicesAccount;
  };
  "restore-ios-purchase": {
    input: Record<string, never>;
    output: RestoreIOSPurchaseOutput;
  };
  "sync-mobile-purchase": {
    input: Record<string, never>;
    output: SyncMobilePurchaseOutput;
  };
  "complete-onboarding": {
    input: CompleteOnboardingInput;
    output: CompleteOnboardingOutput;
  };
  "resolve-twitter-bot-dashboard-viewer": {
    input: ResolveTwitterBotDashboardViewerInput;
    output: ResolveTwitterBotDashboardViewerOutput;
  };
  "get-model-credit-balance": {
    input: Record<string, never>;
    output: {
      balance: ModelCreditBalance;
    };
  };
  "get-model-credit-activity": {
    input: Record<string, never>;
    output: {
      activity: ModelCreditActivity;
    };
  };
  "set-openrouter-credential": {
    input: { apiKey: string };
    output: {
      credential: OpenRouterCredentialStatus;
    };
  };
  "delete-openrouter-credential": {
    input: Record<string, never>;
    output: {
      credential: OpenRouterCredentialStatus;
    };
  };
  "get-openrouter-credential-status": {
    input: Record<string, never>;
    output: {
      credential: OpenRouterCredentialStatus;
    };
  };
  "fetch-openrouter-models": {
    input: Record<string, never>;
    output: OpenRouterModelSummary[];
  };
  /** Refreshes the shared OpenRouter model list, when an OpenRouter key exists. */
  "refresh-openrouter-models": {
    input: { onlyIfMissing: boolean };
    output: { refreshed: boolean };
  };
  "manage-openrouter-key": {
    input:
      | {
          action: "save";
          openRouterApiKey?: string;
        }
      | {
          action: "remove";
        };
    output: {
      settings: UserSettings;
    };
  };
  "manage-x-sync": {
    input: ManageXSyncInput;
    output: ManageXSyncOutput;
  };
  "manage-x-developer-credentials": {
    input:
      | { action: "get" }
      | {
          action: "save";
          credentials: XDeveloperCredentialInput;
        }
      | { action: "remove" };
    output: {
      credential: XDeveloperCredentialStatus;
    };
  };
  "manage-elevenlabs-key": {
    input:
      | { action: "get" }
      | { action: "save"; apiKey: string }
      | { action: "remove" };
    output: {
      credential: ElevenLabsCredentialStatus;
    };
  };
  "create-landing-demo-session": {
    input: {
      slug?: string | null;
    };
    output: {
      session: AuthSessionPayload;
    };
  };
  "claim-twitter-bot-account": {
    input: {
      expectedTwitterHandle?: string | null;
    };
    output: {
      claimed: boolean;
      twitterUserId?: string | null;
      twitterHandle?: string | null;
      placeholderUserId?: string | null;
      reason?: "handle-mismatch";
    };
  };
  "migrate-user-data": {
    input: {
      action: "start" | "process" | "status";
      legacyFirebaseUid?: string;
      dryRun?: boolean;
      maxDocsPerStep?: number;
      mode?: "full" | "delta";
      cutoffAt?: string;
      since?: string;
      skipEmbeddings?: boolean;
      source?: "firebase-production" | "local-source-override";
      sourceOverride?: unknown;
    };
    output: {
      completed: boolean;
      state?: {
        phase: string;
        status: "not_started" | "running" | "complete" | "failed";
        error?: string;
      };
      execution?: {
        status: "idle" | "running";
        lockExpiresAt?: string;
        lastStartedAt?: string;
        lastFinishedAt?: string;
      };
      nextSuggestedAction?: string;
      userId?: string;
    };
  };
  "self-serve-user-data-migration": {
    input:
      | {
          action: "preflight";
          firebaseIdToken: string;
        }
      | {
          action: "start";
          firebaseIdToken: string;
        }
      | { action: "status" }
      | { action: "dismiss" };
    output:
      | {
          preflight: LegacyMigrationPreflight;
        }
      | {
          status: SelfServeMigrationStatus | null;
          conflict?: SelfServeMigrationConflict;
        };
  };
}
