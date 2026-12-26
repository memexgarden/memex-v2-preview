import type { ConnectSelfHostedInstanceRequest } from "@app/common/features/memex-services/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type {
  OAuthProviderId,
  AuthSessionPayload,
  AuthSecondFactorChallenge,
  AuthSecondFactorVerification,
  AuthTwoFactorEnrollment,
  AuthTwoFactorStatus,
  AuthUser,
  OAuthLinkOptions,
  OAuthRequestOptions,
} from "@app/common/features/auth/services/types";
import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import type { ResolveTwitterBotDashboardViewerOutput } from "@app/common/features/twitter-bot/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type { TwitterClaimDashboardNotice } from "../types";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type { AuthExtensionSessionLinkStorage } from "../storage/auth-extension-session-link-storage";
import type { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";
import type {
  AppAuthServiceInterface,
  AuthExtensionBrowserServiceInterface,
} from "../services/types";
export type AuthBackgroundEvent =
  | {
      type: "authStateChanged";
      user: UserDoc | null;
      hasAuthSession: boolean;
    }
  | {
      type: "migrationStateChanged";
      state: "idle" | "migrating" | "complete" | "error";
    };
/** The signed-in user's boot data, with the profile already applied. */
export type CurrentUserBootResult = {
  user: UserDoc;
  publicProfile: PublicUserProfile | null;
  libraryResources: LibraryResourceSnapshot;
};
type AuthEmailPasswordResult = UserDoc & { isNewUser?: boolean };
export interface AuthBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<AuthBackgroundEvent> {
  getCurrentAuthUser(): Promise<AuthUser | null>;
  /** Asks the auth server once, and ends a session that it does not know. */
  checkStoredSession(): Promise<void>;
  hydrateCurrentUserProfile(): Promise<UserDoc | null>;
  /**
   * Confirms the session and reads the user's boot data in one call. Null
   * when there is no session, on the auth callback route, or for a user
   * without a profile yet: the caller then runs the regular hydration.
   */
  hydrateCurrentUserBootBundle(): Promise<CurrentUserBootResult | null>;
  /** The profile cached at the last sign-in, without a session check. */
  readCachedCurrentUserForBoot(): Promise<UserDoc | null>;
  getCachedCurrentUser(): Promise<UserDoc | null>;
  getCurrentUserMemexHandle(): Promise<{
    userId: string;
    memexHandle: string | null;
  } | null>;
  getCurrentUser(
    openIfNotLoggedIn?: boolean,
    options?: {
      refreshIfStale?: boolean;
    },
  ): Promise<UserDoc | null>;
  refreshCurrentUser(openIfNotLoggedIn?: boolean): Promise<UserDoc | null>;
  markCurrentUserFeaturebaseSignedUp(): Promise<UserDoc | null>;
  ensureAnonymousUser(): Promise<UserDoc | null>;
  ensureLandingDemoUser(): Promise<UserDoc>;
  createLandingDemoSession(params: {
    slug: string;
  }): Promise<AuthSessionPayload>;
  startLandingDemoConversionOnboarding(params: {
    expectedUserId: string;
  }): Promise<UserDoc>;
  ensureAnonymousUserForSharedInvite(params: { key: string }): Promise<{
    user: UserDoc | null;
    sharedInvite: ResolveSharedInviteOutput;
  }>;
  authWithEmailAndPassword(
    email: string,
    password: string,
    method: "login" | "signup",
  ): Promise<AuthEmailPasswordResult>;
  signInWithPasswordOrChallenge(
    email: string,
    password: string,
  ): Promise<{ user: AuthEmailPasswordResult } | AuthSecondFactorChallenge>;
  signInWithSecondFactor(
    verification: AuthSecondFactorVerification,
  ): Promise<AuthEmailPasswordResult>;
  // Each fails without a change when `userId` is not the signed-in account.
  getTwoFactorStatus: AppAuthServiceInterface["getTwoFactorStatus"];
  enableTwoFactor: AppAuthServiceInterface["enableTwoFactor"];
  verifyTwoFactorEnrollment: AppAuthServiceInterface["verifyTwoFactorEnrollment"];
  disableTwoFactor: AppAuthServiceInterface["disableTwoFactor"];
  resetPasswordWithToken(token: string, password: string): Promise<void>;
  fetchSignInMethodsForEmail(email: string): Promise<string[]>;
  sendPasswordResetEmail(email: string): Promise<void>;
  /** Fails without a change when `userId` is not the signed-in account. */
  updatePassword(password: string, params: { userId: string }): Promise<void>;
  convertAnonymousUserWithEmailAndPassword(
    email: string,
    password: string,
  ): Promise<
    UserDoc & {
      isNewUser?: boolean;
    }
  >;
  signOut(): Promise<void>;
  /** Fails without a change when `userId` is not the signed-in account. */
  deleteAccount(params: { userId: string }): Promise<void>;
  requestOAuth(
    provider: OAuthProviderId,
    options?: OAuthRequestOptions,
    rpcOptions?: RpcCallOptions,
  ): Promise<{
    isNewUser?: boolean;
    url?: string;
  } | void>;
  /** Fails without a request when `userId` is not the signed-in account. */
  linkOAuthIdentity(
    provider: OAuthProviderId,
    options: OAuthLinkOptions,
    rpcOptions?: RpcCallOptions,
  ): Promise<{
    url?: string;
  } | void>;
  initializeUserFn(options?: {
    accessToken?: string;
    userId?: string;
    providerId?: OAuthProviderId | null;
    providerToken?: string | null;
    sharedInviteKey?: string;
    clientTimeZone?: string | null;
  }): Promise<{
    ok: boolean;
    sharedInvite?: ResolveSharedInviteOutput;
  }>;
  refreshIdToken(): Promise<AuthSessionPayload>;
  loginWithToken(session: AuthSessionPayload): Promise<{
    isNewUser?: boolean;
    session?: AuthSessionPayload;
  }>;
  completeOAuthFromCallbackUrl(
    callbackUrl: string,
    provider?: OAuthProviderId,
  ): Promise<{
    isNewUser?: boolean;
  }>;
  /** Does nothing when another account than `userId` is the current one. */
  setCurrentUserEntitlements(
    userId: string,
    entitlements: UsageEntitlement | null,
  ): Promise<void>;
  setCurrentUserEntitlementsInMemory(
    userId: string,
    entitlements: UsageEntitlement | null,
  ): Promise<void>;
  confirmAuth(): Promise<void>;
  waitForSync(): Promise<void>;
  resolveTwitterBotDashboardViewer(params: {
    tid: string;
  }): Promise<ResolveTwitterBotDashboardViewerOutput>;
  claimTwitterBotAccount(
    params: CloudFunctionMap["claim-twitter-bot-account"]["input"] & {
      expectedUserId?: string;
    },
  ): Promise<CloudFunctionMap["claim-twitter-bot-account"]["output"]>;
  storeTwitterClaimDashboardNotice(
    notice: TwitterClaimDashboardNotice,
  ): Promise<void>;
  consumeTwitterClaimDashboardNotice(): Promise<TwitterClaimDashboardNotice | null>;
  preflightSelfServeMigration(params: {
    firebaseIdToken: string;
  }): Promise<CloudFunctionMap["self-serve-user-data-migration"]["output"]>;
  startSelfServeMigration(params: {
    firebaseIdToken: string;
  }): Promise<CloudFunctionMap["self-serve-user-data-migration"]["output"]>;
  getSelfServeMigrationStatus(): Promise<
    CloudFunctionMap["self-serve-user-data-migration"]["output"]
  >;
  dismissSelfServeMigration(): Promise<
    CloudFunctionMap["self-serve-user-data-migration"]["output"]
  >;
  storeXSyncConnectProviderToken(params: {
    search: string;
    providerToken: string | null | undefined;
    providerRefreshToken?: string | null;
  }): Promise<void>;
  storeXSyncConnectProviderTokenFromUrl(params: {
    search: string;
    hash: string;
  }): Promise<void>;
  startXSyncConnect(params: { userId: string }): Promise<string>;
  consumeXSyncConnectProviderToken(params: { userId: string }): Promise<{
    providerToken: string;
    providerRefreshToken: string | null;
  } | null>;
}
export interface AuthBackgroundState {
  pendingOAuthTabId: number | null;
  pendingOAuthProvider: OAuthProviderId | null;
  syncState: "pristine" | "running" | "success" | "error" | "timeout";
  migrationState: "idle" | "migrating" | "complete" | "error";
}
export type OffscreenAuthResponseMessage =
  | {
      type: "MEMEX_OFFSCREEN_AUTH_RESULT";
      requestId: string;
      provider: OAuthProviderId;
      credential: AuthSessionPayload;
    }
  | {
      type: "MEMEX_OFFSCREEN_AUTH_ERROR";
      requestId: string;
      provider: OAuthProviderId;
      error: {
        code?: string | null;
        message?: string | null;
      };
    };
export interface ConnectInstanceApprovalBackgroundRemoteInterface {
  approve(request: ConnectSelfHostedInstanceRequest): void;
  revoke(request: ConnectSelfHostedInstanceRequest): void;
  isApproved(request: ConnectSelfHostedInstanceRequest): boolean;
}
export interface Deps extends Omit<BackgroundModuleDeps, "webExtAPIs"> {
  extensionBrowser: AuthExtensionBrowserServiceInterface;
  extensionSessionLinkStorage: AuthExtensionSessionLinkStorage;
  currentUserCacheStorage: AuthCurrentUserCacheStorage;
  /** The backend profile of the server that this extension uses. */
  getActiveBackendProfile(): Promise<{
    discovery: { publicOrigin: string; appUrl: string };
  }>;
  isWebApp: boolean;
  isObsidian: boolean;
}
export type InitializeUserFunctionOutput = {
  ok: boolean;
  sharedInvite?: ResolveSharedInviteOutput;
};
