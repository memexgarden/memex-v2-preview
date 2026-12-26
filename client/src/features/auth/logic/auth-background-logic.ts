import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { Effect } from "effect";
import type {
  OAuthProviderId,
  AuthSessionPayload,
  AuthSecondFactorVerification,
  AuthUser,
  OAuthLinkOptions,
  OAuthRequestOptions,
} from "@app/common/features/auth/services/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type {
  CurrentUserBootResult,
  Deps,
  InitializeUserFunctionOutput,
  AuthBackgroundEvent,
  AuthBackgroundRemoteInterface,
  AuthBackgroundState,
} from "./types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { UserDoc } from "@app/common/features/users/types";
import { normalizeTwitterClaimDashboardNotice } from "../utils/twitter-claim-mismatch-notice";
import type { TwitterClaimDashboardNotice } from "../types";
import {
  consumeXSyncConnectProviderToken,
  startXSyncConnect,
  storeXSyncConnectProviderToken,
  storeXSyncConnectProviderTokenFromUrl,
} from "../utils/x-sync-connect";
import {
  initializeUser,
  type InitializeUserOptions,
} from "../utils/initialize-user";
import {
  ensureAnonymousUser,
  ensureAnonymousUserForSharedInvite,
} from "../utils/anonymous-sign-in";
import {
  createLandingDemoSession,
  ensureLandingDemoUser,
  startLandingDemoConversionOnboarding,
} from "../utils/landing-demo-sign-in";
import {
  authWithEmailAndPassword,
  convertAnonymousUserWithEmailAndPassword,
  signInWithPasswordOrChallenge,
  signInWithSecondFactor,
} from "../utils/email-password-sign-in";
import {
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  resetPasswordWithToken,
  verifyTwoFactorEnrollment,
} from "../utils/account-security";
import { setCurrentUserEntitlementsInMemory } from "../utils/current-user-entitlements";
import { markCurrentUserFeaturebaseSignedUp } from "../utils/mark-featurebase-signed-up";
import {
  dismissSelfServeMigration,
  getSelfServeMigrationStatus,
  preflightSelfServeMigration,
  startSelfServeMigration,
} from "../utils/self-serve-migration";
import { AuthSessionPlugin } from "./auth-session-plugin";
import { getCurrentAuthUser, startAuthSession } from "../utils/auth-session";
import { CurrentUserPlugin } from "./current-user-plugin";
import {
  getCachedCurrentUser,
  getCurrentUser,
  readCurrentUserMemexHandle,
  hydrateCurrentUserProfile,
  refreshCurrentUser,
} from "../utils/get-current-user";
import { hydrateCurrentUserBootBundle } from "../utils/hydrate-boot-bundle";
import type { AuthOperationContext } from "../utils/operation-context";
import {
  claimTwitterBotAccount,
  completeOAuthFromCallbackUrl,
  loginWithToken,
} from "../utils/provider-sign-in";
import {
  updateStoredUserOnboardingPath,
  updateStoredUserSettings,
} from "../utils/update-stored-user";
import { ExtensionOAuthPlugin } from "./extension-oauth-plugin";
import {
  listenForExtensionOAuthResults,
  requestExtensionOAuth,
} from "../utils/extension-oauth";
import { ExtensionSessionLinkPlugin } from "./extension-session-link-plugin";
import { deleteAccount, signOut } from "../utils/end-session";
import { UserInitializationPlugin } from "./user-initialization-plugin";
type AuthBackgroundPlugins = {
  authSession: AuthSessionPlugin;
  currentUser: CurrentUserPlugin;
  extensionOAuth: ExtensionOAuthPlugin;
  sessionLink: ExtensionSessionLinkPlugin;
  userInitialization: UserInitializationPlugin;
};
export class AuthBackgroundLogic extends LogicWithRPC<
  Deps,
  AuthBackgroundState,
  AuthBackgroundEvent,
  AuthBackgroundRemoteInterface,
  AuthBackgroundPlugins
> {
  async initializeUserFn(
    options?: InitializeUserOptions,
  ): Promise<InitializeUserFunctionOutput> {
    return Effect.runPromise(initializeUser(this.deps.services, options));
  }
  async refreshIdToken() {
    return this.deps.services.auth.refreshIdToken();
  }
  async createLandingDemoSession(params: {
    slug: string;
  }): Promise<AuthSessionPayload> {
    return createLandingDemoSession(this.operationContext(), params);
  }
  /**
   * `skipUserInitialization` is for a runtime that only receives a session
   * the app already initialized the user for, such as the mobile in-page
   * sidebar runtime.
   */
  async loginWithToken(
    session: AuthSessionPayload,
    options?: { skipUserInitialization?: boolean },
  ) {
    return Effect.runPromise(
      loginWithToken(this.operationContext(), session, options),
    );
  }
  async completeOAuthFromCallbackUrl(callbackUrl: string) {
    return Effect.runPromise(
      completeOAuthFromCallbackUrl(this.operationContext(), callbackUrl),
    );
  }
  async claimTwitterBotAccount(
    params: Parameters<typeof claimTwitterBotAccount>[1],
  ) {
    return Effect.runPromise(
      claimTwitterBotAccount(this.operationContext(), params),
    );
  }
  async resolveTwitterBotDashboardViewer(params: { tid: string }) {
    return this.deps.services.cloudFunctions.callFunction(
      "resolve-twitter-bot-dashboard-viewer",
      params,
      {
        skipJwtCheck: true,
      },
    );
  }
  async preflightSelfServeMigration(params: { firebaseIdToken: string }) {
    return preflightSelfServeMigration(this.deps.services, params);
  }
  async startSelfServeMigration(params: { firebaseIdToken: string }) {
    return startSelfServeMigration(this.deps.services, params);
  }
  getSelfServeMigrationStatus() {
    return this.withRpcReadSignal((signal) =>
      getSelfServeMigrationStatus(this.deps.services, signal),
    );
  }
  async dismissSelfServeMigration() {
    return dismissSelfServeMigration(this.deps.services);
  }
  async confirmAuth() {
    this.plugins.extensionOAuth.resolve();
  }
  markCurrentUserFeaturebaseSignedUp = async (): Promise<UserDoc | null> =>
    Effect.runPromise(
      markCurrentUserFeaturebaseSignedUp(this.operationContext()),
    );
  remoteInterface: AuthBackgroundRemoteInterface = this.createRemoteInterface({
    getCurrentAuthUser: this.getCurrentAuthUser,
    checkStoredSession: this.checkStoredSession,
    hydrateCurrentUserProfile: this.hydrateCurrentUserProfile,
    hydrateCurrentUserBootBundle: this.hydrateCurrentUserBootBundle,
    readCachedCurrentUserForBoot: this.readCachedCurrentUserForBoot,
    getCachedCurrentUser: this.getCachedCurrentUser,
    getCurrentUserMemexHandle: this.getCurrentUserMemexHandle,
    getCurrentUser: this.getCurrentUser,
    refreshCurrentUser: this.refreshCurrentUser,
    markCurrentUserFeaturebaseSignedUp: this.markCurrentUserFeaturebaseSignedUp,
    ensureAnonymousUser: this.ensureAnonymousUser,
    ensureLandingDemoUser: this.ensureLandingDemoUser,
    createLandingDemoSession: this.createLandingDemoSession,
    startLandingDemoConversionOnboarding:
      this.startLandingDemoConversionOnboarding,
    ensureAnonymousUserForSharedInvite: this.ensureAnonymousUserForSharedInvite,
    authWithEmailAndPassword: this.authWithEmailAndPassword,
    signInWithPasswordOrChallenge: this.signInWithPasswordOrChallenge,
    signInWithSecondFactor: this.signInWithSecondFactor,
    getTwoFactorStatus: this.getTwoFactorStatus,
    enableTwoFactor: this.enableTwoFactor,
    verifyTwoFactorEnrollment: this.verifyTwoFactorEnrollment,
    disableTwoFactor: this.disableTwoFactor,
    resetPasswordWithToken: this.resetPasswordWithToken,
    fetchSignInMethodsForEmail: this.fetchSignInMethodsForEmail,
    sendPasswordResetEmail: this.sendPasswordResetEmail,
    updatePassword: this.updatePassword,
    convertAnonymousUserWithEmailAndPassword:
      this.convertAnonymousUserWithEmailAndPassword,
    signOut: this.signOut,
    deleteAccount: this.deleteAccount,
    requestOAuth: this.requestOAuth,
    linkOAuthIdentity: this.linkOAuthIdentity,
    initializeUserFn: this.initializeUserFn,
    refreshIdToken: this.refreshIdToken,
    loginWithToken: this.loginWithToken,
    completeOAuthFromCallbackUrl: this.completeOAuthFromCallbackUrl,
    setCurrentUserEntitlements: this.setCurrentUserEntitlements,
    setCurrentUserEntitlementsInMemory: this.setCurrentUserEntitlementsInMemory,
    confirmAuth: this.confirmAuth,
    waitForSync: this.waitForSync,
    resolveTwitterBotDashboardViewer: this.resolveTwitterBotDashboardViewer,
    claimTwitterBotAccount: this.claimTwitterBotAccount,
    storeTwitterClaimDashboardNotice: this.storeTwitterClaimDashboardNotice,
    consumeTwitterClaimDashboardNotice: this.consumeTwitterClaimDashboardNotice,
    preflightSelfServeMigration: this.preflightSelfServeMigration,
    startSelfServeMigration: this.startSelfServeMigration,
    getSelfServeMigrationStatus: this.getSelfServeMigrationStatus,
    dismissSelfServeMigration: this.dismissSelfServeMigration,
    storeXSyncConnectProviderToken: this.storeXSyncConnectProviderToken,
    storeXSyncConnectProviderTokenFromUrl:
      this.storeXSyncConnectProviderTokenFromUrl,
    startXSyncConnect: this.startXSyncConnect,
    consumeXSyncConnectProviderToken: this.consumeXSyncConnectProviderToken,
    events: this.events,
  });
  async waitForSync() {
    const { authSession, sessionLink } = this.plugins;
    await (sessionLink.currentRun ?? authSession.initialLinkRun);
  }
  constructor(deps: Deps) {
    super({
      deps,
      initialState: {
        pendingOAuthTabId: null,
        pendingOAuthProvider: null,
        syncState: "pristine",
        migrationState: "idle",
      },
      plugins: {
        authSession: () => new AuthSessionPlugin(),
        currentUser: ({ currentUserCacheStorage }) =>
          new CurrentUserPlugin({ currentUserCacheStorage }),
        extensionOAuth: () => new ExtensionOAuthPlugin(),
        sessionLink: () => new ExtensionSessionLinkPlugin(),
        userInitialization: (pluginDeps) =>
          new UserInitializationPlugin(pluginDeps),
      },
    });
  }
  /**
   * A method, not a field: each RPC call has its own receiver, and only that
   * receiver has the tab of the call.
   */
  private operationContext(): AuthOperationContext {
    const { services, storage } = this.deps;
    return {
      auth: services.auth,
      cloudFunctions: services.cloudFunctions,
      logger: services.logger,
      userStorage: storage.user,
      errorHandling: services.errorHandling,
      webExtension: services.webExtension,
      contentScriptRpcClient: this.deps.contentScriptRpcClient,
      optionsScriptRpcClient: this.deps.optionsScriptRpcClient,
      extensionSessionLinkStorage: this.deps.extensionSessionLinkStorage,
      extensionBrowser: this.deps.extensionBrowser,
      getActiveBackendProfile: this.deps.getActiveBackendProfile,
      isWebApp: this.deps.isWebApp,
      isObsidian: this.deps.isObsidian,
      disableExtensionAuthSync: this.deps.disableExtensionAuthSync,
      ...this.plugins,
      events: this.events,
      callingTabId: this.rpcContext?.callingTabId,
      getCurrentAuthUser: () => this.getCurrentAuthUser(),
      getPendingOAuth: () => ({
        tabId: this.state.pendingOAuthTabId,
        provider: this.state.pendingOAuthProvider,
      }),
      setPendingOAuth: ({ tabId, provider }) => {
        this.setState({
          pendingOAuthTabId: tabId,
          pendingOAuthProvider: provider,
        });
      },
      setSyncState: (syncState) => {
        this.setState({ syncState });
      },
    };
  }
  async storeTwitterClaimDashboardNotice(
    notice: TwitterClaimDashboardNotice,
  ): Promise<void> {
    this.deps.storage.auth.storeTwitterClaimDashboardNotice(notice);
  }
  async consumeTwitterClaimDashboardNotice(): Promise<TwitterClaimDashboardNotice | null> {
    return normalizeTwitterClaimDashboardNotice(
      this.deps.storage.auth.consumeTwitterClaimDashboardNotice(),
    );
  }
  storeXSyncConnectProviderToken(
    params: Parameters<typeof storeXSyncConnectProviderToken>[1],
  ): Promise<void> {
    return Effect.runPromise(
      storeXSyncConnectProviderToken(this.deps.storage.auth, params),
    );
  }
  storeXSyncConnectProviderTokenFromUrl(params: {
    search: string;
    hash: string;
  }): Promise<void> {
    return Effect.runPromise(
      storeXSyncConnectProviderTokenFromUrl(this.deps.storage.auth, params),
    );
  }
  startXSyncConnect(params: { userId: string }): Promise<string> {
    const { crypto } = this.deps.services;
    return Effect.runPromise(
      startXSyncConnect({
        authStorage: this.deps.storage.auth,
        crypto,
        userId: params.userId,
      }),
    );
  }
  consumeXSyncConnectProviderToken(params: { userId: string }) {
    return Effect.runPromise(
      consumeXSyncConnectProviderToken(this.deps.storage.auth, params),
    );
  }
  protected async onInitialize() {
    const runSignal = this.signal;
    this.registerCleanup(() => this.plugins.authSession.reset());
    this.registerCleanup(
      listenForExtensionOAuthResults(this.operationContext()),
    );
    await Effect.runPromise(
      startAuthSession({
        ...this.operationContext(),
        signal: runSignal,
        registerCleanup: (cleanup) => this.registerCleanup(cleanup),
      }),
    );
  }
  getCurrentAuthUser(): Promise<AuthUser | null> {
    return getCurrentAuthUser(this.operationContext());
  }
  checkStoredSession(): Promise<void> {
    return this.deps.services.auth.authStateReady();
  }
  async hydrateCurrentUserProfile(): Promise<UserDoc | null> {
    return Effect.runPromise(
      hydrateCurrentUserProfile(this.operationContext()),
    );
  }
  async hydrateCurrentUserBootBundle(): Promise<CurrentUserBootResult | null> {
    return Effect.runPromise(
      hydrateCurrentUserBootBundle(this.operationContext()),
    );
  }
  getCurrentUserMemexHandle() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(readCurrentUserMemexHandle(this.operationContext()), signal),
    );
  }
  /**
   * The profile stored at the last sign-in on this device, read without a
   * session check or a network call. Sign-out clears it, so the boot shows
   * it at once and the profile hydration confirms the session afterwards.
   */
  async readCachedCurrentUserForBoot(): Promise<UserDoc | null> {
    return this.plugins.currentUser.readStoredUser();
  }
  async getCachedCurrentUser(): Promise<UserDoc | null> {
    return Effect.runPromise(getCachedCurrentUser(this.plugins));
  }
  async updateCachedCurrentUserSettings(params: {
    userId: string;
    settings: UserSettings;
    isSave: boolean;
  }): Promise<void> {
    return Effect.runPromise(
      updateStoredUserSettings(this.operationContext(), params),
    );
  }
  async updateCachedCurrentUserOnboardingPath(
    onboardingPath: OnboardingPathDoc,
    expectedUserId?: string,
  ): Promise<void> {
    return Effect.runPromise(
      updateStoredUserOnboardingPath(
        this.operationContext(),
        onboardingPath,
        expectedUserId,
      ),
    );
  }
  async getCurrentUser(
    openIfNotLoggedIn = false,
    options: {
      refreshIfStale?: boolean;
    } = {},
  ) {
    return Effect.runPromise(
      getCurrentUser(this.operationContext(), openIfNotLoggedIn, options),
    );
  }
  async refreshCurrentUser(openIfNotLoggedIn = false) {
    return Effect.runPromise(
      refreshCurrentUser(this.operationContext(), openIfNotLoggedIn),
    );
  }
  async ensureAnonymousUser(): Promise<UserDoc | null> {
    return Effect.runPromise(ensureAnonymousUser(this.operationContext()));
  }
  async ensureLandingDemoUser(): Promise<UserDoc> {
    return Effect.runPromise(ensureLandingDemoUser(this.operationContext()));
  }
  async startLandingDemoConversionOnboarding(params: {
    expectedUserId: string;
  }): Promise<UserDoc> {
    return Effect.runPromise(
      startLandingDemoConversionOnboarding(this.operationContext(), params),
    );
  }
  async ensureAnonymousUserForSharedInvite(params: { key: string }) {
    return Effect.runPromise(
      ensureAnonymousUserForSharedInvite(this.operationContext(), params),
    );
  }
  async authWithEmailAndPassword(
    email: string,
    password: string,
    method: "login" | "signup",
  ) {
    return Effect.runPromise(
      authWithEmailAndPassword(this.operationContext(), {
        email,
        password,
        method,
      }),
    );
  }
  signInWithPasswordOrChallenge(email: string, password: string) {
    return Effect.runPromise(
      signInWithPasswordOrChallenge(this.operationContext(), email, password),
    );
  }
  signInWithSecondFactor(verification: AuthSecondFactorVerification) {
    return Effect.runPromise(
      signInWithSecondFactor(this.operationContext(), verification),
    );
  }
  getTwoFactorStatus(params: { userId: string }) {
    return Effect.runPromise(getTwoFactorStatus(this.deps.services, params));
  }
  enableTwoFactor(params: { userId: string; password?: string }) {
    return Effect.runPromise(enableTwoFactor(this.deps.services, params));
  }
  verifyTwoFactorEnrollment(params: { userId: string; code: string }) {
    return Effect.runPromise(
      verifyTwoFactorEnrollment(this.deps.services, params),
    );
  }
  disableTwoFactor(params: { userId: string; password?: string }) {
    return Effect.runPromise(disableTwoFactor(this.deps.services, params));
  }
  resetPasswordWithToken(token: string, password: string) {
    return Effect.runPromise(
      resetPasswordWithToken(this.deps.services, token, password),
    );
  }
  async fetchSignInMethodsForEmail(email: string) {
    return this.deps.services.auth.fetchSignInMethodsForEmail(email);
  }
  async sendPasswordResetEmail(email: string) {
    await this.deps.services.auth.sendPasswordResetEmail(email);
  }
  updatePassword(password: string, params: { userId: string }) {
    return this.deps.services.auth.updatePassword(password, params);
  }
  async convertAnonymousUserWithEmailAndPassword(
    email: string,
    password: string,
  ) {
    return Effect.runPromise(
      convertAnonymousUserWithEmailAndPassword(
        this.operationContext(),
        email,
        password,
      ),
    );
  }
  async setCurrentUserEntitlements(
    userId: string,
    entitlements: UsageEntitlement | null,
  ): Promise<void> {
    return this.setCurrentUserEntitlementsInMemory(userId, entitlements);
  }
  async setCurrentUserEntitlementsInMemory(
    userId: string,
    entitlements: UsageEntitlement | null,
  ): Promise<void> {
    return Effect.runPromise(
      setCurrentUserEntitlementsInMemory(this.operationContext(), {
        userId,
        entitlements,
      }),
    );
  }
  async signOut() {
    await Effect.runPromise(signOut(this.operationContext()));
  }
  async deleteAccount(params: { userId: string }) {
    await Effect.runPromise(deleteAccount(this.operationContext(), params));
  }
  async requestOAuth(
    provider: OAuthProviderId,
    options?: OAuthRequestOptions,
  ): Promise<{
    isNewUser?: boolean;
    url?: string;
  } | void> {
    if (this.deps.isWebApp || this.deps.isObsidian) {
      return this.deps.services.auth.signInWithOAuth(provider, options);
      // In web mode, Memex Auth redirects the current window to the provider.
      // Auth completion and user initialization happen on the callback round-trip
      // through the auth listener of startAuthSession().
    }
    return Effect.runPromise(
      requestExtensionOAuth(this.operationContext(), provider, options),
    );
  }
  linkOAuthIdentity(
    provider: OAuthProviderId,
    options: OAuthLinkOptions,
  ): Promise<{
    url?: string;
  } | void> {
    return this.deps.services.auth.linkOAuthIdentity(provider, options);
  }
}
