import { createInitialOnboardingPath } from "@app/common/features/onboarding/utils";
import type {
  CurrentUserBootResult,
  Deps,
  InitializeUserFunctionOutput,
  OffscreenAuthResponseMessage,
} from "./types";
import { type Resolvable } from "@/utils/resolvable";
import type {
  OAuthProviderId,
  AuthSessionPayload,
  AuthSecondFactorVerification,
  AuthUser,
  CompletedOAuthSessionPayload,
  OAuthRequestOptions,
} from "@app/common/features/auth/services/types";
import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type { AuthCurrentUserCacheStorage } from "../storage/current-user-cache";
import type { AuthMigrationBackgroundLogic } from "./auth-migration-background-logic";
import type { AuthStorage } from "../storage/auth-storage";
import { type TwitterClaimDashboardNotice } from "../utils/twitter-claim-mismatch-notice";
import type {
  AuthBackgroundEvent,
  AuthBackgroundRemoteInterface,
  AuthBackgroundState,
} from "./types";
import { LogicWithRPC } from "@/features/web-extension-rpc/stateful-logic/logic";
import { resolvablePromise } from "@/utils/resolvable";
import type { UserDoc } from "@app/common/features/users/types";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartResponse,
} from "../offscreen-messages";
import {
  getMemexUrl,
  isMemexGetStartedPage,
  isMemexPage,
  isMemexUrl,
} from "@/utils/memex-url-utils";
import { getNewUserLandingUrl } from "../utils/new-user-onboarding-url";
import { timeDashboardLoad } from "@/utils/dashboard-load-benchmark";
import {
  EXTENSION_ONBOARDING_QUERY_PARAM,
  EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
} from "@app/common/features/onboarding/extension-progress";
import {
  LANDING_DEMO_DEFAULT_SLUG,
  isDemoUserId,
} from "@app/common/features/demo-mode/types";
import {
  attachExtensionSessionLinkNavigationListener,
  type ExtensionSessionLinkNavigation,
} from "../utils/extension-session-link-navigation";
import type { AuthBrowserWindow } from "../services/types";
import { getApiUrl } from "@/setup/api-url";
import {
  getClientTimeZone,
  isLinkableAuthUser,
  isRecentlyCreatedAuthUser,
} from "../utils/auth-user-checks";
import { normalizeTwitterClaimDashboardNotice } from "../utils/twitter-claim-mismatch-notice";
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
import { CurrentUserPlugin } from "./current-user-plugin";
import { commitCurrentUser } from "../utils/commit-current-user";
import { getCurrentUser, refreshCurrentUser } from "../utils/get-current-user";
import { hydrateCurrentUserBootBundle } from "../utils/hydrate-boot-bundle";
import { hydrateCurrentUser } from "../utils/hydrate-current-user";
import type { AuthOperationContext } from "../utils/operation-context";
import { readUserDoc, waitForUserDoc } from "../utils/read-user-doc";
import { redirectNewUser } from "../utils/redirect-new-user";
import {
  updateStoredUserOnboardingPath,
  updateStoredUserSettings,
} from "../utils/update-stored-user";
import { withUserHydrationTimeout } from "../utils/user-hydration-timeout";
import { UserInitializationPlugin } from "./user-initialization-plugin";
declare const self: ServiceWorkerGlobalScope;
type AuthBackgroundPlugins = {
  currentUser: CurrentUserPlugin;
  userInitialization: UserInitializationPlugin;
};
export class AuthBackgroundLogic extends LogicWithRPC<
  Deps,
  AuthBackgroundState,
  AuthBackgroundEvent,
  AuthBackgroundRemoteInterface,
  AuthBackgroundPlugins
> {
  private pendingOAuthResolvable: Resolvable<{
    isNewUser?: boolean;
  } | void> | null = null;
  private pendingOAuthOptions: OAuthRequestOptions | null = null;
  private isSyncSetup = false;
  private currentAuthUser: AuthUser | null | undefined = undefined;
  private hasCompletedInitialAuthRead = false;
  private extensionOnboardingHandoffInProgress = false;
  async initializeUserFn(
    options?: InitializeUserOptions,
  ): Promise<InitializeUserFunctionOutput> {
    return initializeUser(this.deps.services, options);
  }
  async refreshIdToken() {
    return this.deps.services.auth.refreshIdToken();
  }
  async createLandingDemoSession(params: {
    slug: string;
  }): Promise<AuthSessionPayload> {
    const result = await this.deps.services.cloudFunctions.callFunction(
      "create-landing-demo-session",
      {
        slug: params.slug,
      },
    );
    return result.session;
  }
  private async syncLinkedXProfile(
    providerToken: string | null | undefined,
    accessToken?: string,
  ): Promise<void> {
    const normalizedProviderToken = providerToken?.trim();
    if (!normalizedProviderToken) {
      return;
    }
    try {
      await this.deps.services.cloudFunctions.call(
        "sync-x-profile",
        {
          providerToken: normalizedProviderToken,
        },
        {
          accessToken,
        },
      );
    } catch (error) {
      this.deps.services.logger.error("Failed to sync linked X profile", {
        error,
      });
    }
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
    const { services } = this.deps;
    try {
      const authUser = await services.auth.loginWithCustomToken(session);
      const refreshedSession = await services.auth
        .refreshIdToken()
        .catch(() => null);
      const isNewUser = isRecentlyCreatedAuthUser(authUser);
      if (!options?.skipUserInitialization) {
        await this.plugins.userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken: refreshedSession?.accessToken,
        });
      }
      await this.syncLinkedXProfile(
        refreshedSession?.providerToken ?? session.providerToken,
        refreshedSession?.accessToken ?? session.accessToken,
      );
      return {
        isNewUser,
        session: refreshedSession ?? session,
      };
    } catch (e) {
      this.deps.services.logger.error("Failed to log in with token", {
        error: e,
      });
      throw e;
    }
  }
  async completeOAuthFromCallbackUrl(callbackUrl: string) {
    const completedSession =
      await this.deps.services.auth.completeOAuthFromCallbackUrl(callbackUrl);
    const providerAuthUser = await this.deps.services.auth.getCurrentUser();
    const { isNewUser } = await this.finishProviderSignIn(
      completedSession,
      providerAuthUser,
    );
    return { isNewUser };
  }
  private async finishProviderSignIn(
    completedSession: CompletedOAuthSessionPayload,
    providerAuthUser: AuthUser | null,
  ) {
    if (completedSession.providerId === "twitter") {
      const authUser = providerAuthUser;
      if (authUser?.uid) {
        await this.plugins.userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken: completedSession.accessToken,
          providerId: completedSession.providerId,
          providerToken: completedSession.providerToken,
        });
        await this.syncLinkedXProfile(
          completedSession.providerToken,
          completedSession.accessToken,
        );
      }
      await this.claimTwitterBotAccount({});
    }
    if (
      (completedSession.providerId === "google" ||
        completedSession.providerId === "chatgpt" ||
        completedSession.providerId === "claude" ||
        completedSession.providerId === "grok") &&
      providerAuthUser?.uid
    ) {
      await this.plugins.userInitialization.initializeOnce({
        userId: providerAuthUser.uid,
        accessToken: completedSession.accessToken,
        providerId: completedSession.providerId,
        providerToken: completedSession.providerToken,
      });
    }
    const authUser = providerAuthUser;
    const isNewUser = authUser ? isRecentlyCreatedAuthUser(authUser) : false;
    const user = await hydrateCurrentUser(this.operationContext(), authUser);
    if (authUser && !user) {
      throw new Error(
        "Authenticated session created, but user profile could not be loaded",
      );
    }
    return {
      isNewUser,
      user,
    };
  }
  async claimTwitterBotAccount(
    params: CloudFunctionMap["claim-twitter-bot-account"]["input"],
  ) {
    const result = await this.deps.services.cloudFunctions.callFunction(
      "claim-twitter-bot-account",
      params,
    );
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!authUser) {
      return result;
    }
    const refreshedUser =
      (await readUserDoc(this.operationContext(), authUser)) ??
      (await waitForUserDoc(this.operationContext(), authUser, 1));
    if (refreshedUser) {
      await commitCurrentUser(this.operationContext(), {
        user: refreshedUser,
        authUserId: authUser.uid,
      });
    }
    return result;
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
    return this.deps.services.cloudFunctions.callFunction(
      "self-serve-user-data-migration",
      {
        action: "preflight",
        firebaseIdToken: params.firebaseIdToken,
      },
      {
        skipJwtCheck: true,
      },
    );
  }
  async startSelfServeMigration(params: { firebaseIdToken: string }) {
    return this.deps.services.cloudFunctions.callFunction(
      "self-serve-user-data-migration",
      {
        action: "start",
        firebaseIdToken: params.firebaseIdToken,
      },
    );
  }
  async getSelfServeMigrationStatus() {
    return this.deps.services.cloudFunctions.callFunction(
      "self-serve-user-data-migration",
      {
        action: "status",
      },
    );
  }
  async dismissSelfServeMigration() {
    return this.deps.services.cloudFunctions.callFunction(
      "self-serve-user-data-migration",
      {
        action: "dismiss",
      },
    );
  }
  async confirmAuth() {
    this.pendingOAuthResolvable?.resolve();
    this.pendingOAuthResolvable = null;
  }
  markCurrentUserFeaturebaseSignedUp = async (): Promise<UserDoc | null> => {
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!authUser) {
      throw new Error("Unauthorized");
    }
    await this.deps.storage.user.updateUser(authUser.uid, {
      featurebaseSignedUp: true,
    });
    const user = await readUserDoc(this.operationContext(), authUser);
    if (!user) {
      return null;
    }
    this.plugins.currentUser.setUser(user);
    await this.plugins.currentUser.persist().catch(() => undefined);
    this.events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: true,
    });
    return user;
  };
  remoteInterface: AuthBackgroundRemoteInterface = {
    getCurrentAuthUser: this.getCurrentAuthUser,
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
    updateAnonymousEmail: this.updateAnonymousEmail,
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
    storeTwitterClaimDashboardNotice:
      this.storeTwitterClaimDashboardNotice.bind(this),
    consumeTwitterClaimDashboardNotice:
      this.consumeTwitterClaimDashboardNotice.bind(this),
    preflightSelfServeMigration: this.preflightSelfServeMigration.bind(this),
    startSelfServeMigration: this.startSelfServeMigration.bind(this),
    getSelfServeMigrationStatus: this.getSelfServeMigrationStatus.bind(this),
    dismissSelfServeMigration: this.dismissSelfServeMigration.bind(this),
    storeXSyncConnectProviderToken:
      this.storeXSyncConnectProviderToken.bind(this),
    storeXSyncConnectProviderTokenFromUrl:
      this.storeXSyncConnectProviderTokenFromUrl.bind(this),
    startXSyncConnect: this.startXSyncConnect.bind(this),
    consumeXSyncConnectProviderToken:
      this.consumeXSyncConnectProviderToken.bind(this),
    events: this.events,
  };
  async waitForSync() {
    await (this.initialSyncPromise ?? Promise.resolve());
  }
  constructor(
    deps: Deps,
    private readonly migrationBackground: AuthMigrationBackgroundLogic,
    currentUserCacheStorage: AuthCurrentUserCacheStorage,
    private readonly authStorage: AuthStorage,
  ) {
    super({
      deps,
      initialState: {
        pendingOAuthTabId: null,
        pendingOAuthProvider: null,
        syncState: "pristine",
        migrationState: "idle",
      },
      plugins: {
        currentUser: () => new CurrentUserPlugin({ currentUserCacheStorage }),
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
    const { services, storage, extensionBrowser, isWebApp } = this.deps;
    return {
      auth: services.auth,
      cloudFunctions: services.cloudFunctions,
      logger: services.logger,
      userStorage: storage.user,
      extensionBrowser,
      isWebApp,
      ...this.plugins,
      events: this.events,
      callingTabId: this.rpcContext?.callingTabId,
      getCurrentAuthUser: () => this.getCurrentAuthUser(),
      setCurrentAuthUser: (authUser) => {
        this.currentAuthUser = authUser;
      },
    };
  }
  async storeTwitterClaimDashboardNotice(
    notice: TwitterClaimDashboardNotice,
  ): Promise<void> {
    this.authStorage.storeTwitterClaimDashboardNotice(notice);
  }
  async consumeTwitterClaimDashboardNotice(): Promise<TwitterClaimDashboardNotice | null> {
    return normalizeTwitterClaimDashboardNotice(
      this.authStorage.consumeTwitterClaimDashboardNotice(),
    );
  }
  storeXSyncConnectProviderToken(
    params: Parameters<typeof storeXSyncConnectProviderToken>[1],
  ): Promise<void> {
    return storeXSyncConnectProviderToken(this.authStorage, params);
  }
  storeXSyncConnectProviderTokenFromUrl(params: {
    search: string;
    hash: string;
  }): Promise<void> {
    return storeXSyncConnectProviderTokenFromUrl(this.authStorage, params);
  }
  startXSyncConnect(): Promise<string> {
    const { crypto } = this.deps.services;
    return startXSyncConnect({ authStorage: this.authStorage, crypto });
  }
  consumeXSyncConnectProviderToken() {
    return consumeXSyncConnectProviderToken(this.authStorage);
  }
  private initialSyncPromise: Promise<void> | null = null;
  protected async onInitialize() {
    // Client startup leaves migration runs to the server.
    void this.migrationBackground;
    this.setupOffscreenOAuthListener();
    if (!this.isSyncSetup) {
      this.isSyncSetup = true;
      if (this.deps.disableExtensionAuthSync) {
        this.setState({
          syncState: "success",
        });
        this.initialSyncPromise = Promise.resolve();
      } else {
        this.initialSyncPromise = timeDashboardLoad(
          "auth.initialize:setup-extension-session-link",
          () => this.setupExtensionSessionLink(),
        );
        // Captured in the run; waitForSync callers still see it.
        this.initialSyncPromise.catch(() => undefined);
      }
      this.setupAuthChangeListener();
      const hadBootstrappedUser = this.plugins.currentUser.user != null;
      let initialAuthReadSucceeded = false;
      try {
        const authUser = await timeDashboardLoad(
          "auth.initialize:get-current-user",
          () => this.readAuthUserAfterInitialLinkRestore(),
        );
        this.currentAuthUser = authUser;
        initialAuthReadSucceeded = true;
      } catch (error) {
        this.currentAuthUser = null;
        this.deps.services.logger.error(
          "Failed to read current auth user during auth bootstrap",
          { error },
        );
      }
      this.hasCompletedInitialAuthRead = true;
      if (initialAuthReadSucceeded && this.currentAuthUser == null) {
        await this.plugins.currentUser.clear().catch(() => undefined);
        this.events.emitDetached({
          type: "authStateChanged",
          user: null,
          hasAuthSession: false,
        });
      } else if (
        hadBootstrappedUser &&
        this.currentAuthUser != null &&
        this.plugins.currentUser.user?.id !== this.currentAuthUser.uid
      ) {
        await this.plugins.currentUser.clear().catch(() => undefined);
      }
    }
  }
  private setupAuthChangeListener() {
    const unsubscribe = this.deps.services.auth.onAuthStateChanged(
      (authUser) => {
        const nextAuthUserId = authUser?.uid ?? null;
        const previousAuthUserId = this.currentAuthUser?.uid ?? null;
        this.currentAuthUser = authUser;
        if (
          !this.hasCompletedInitialAuthRead ||
          previousAuthUserId === nextAuthUserId
        ) {
          return;
        }
        if (previousAuthUserId !== nextAuthUserId) {
          this.plugins.currentUser.setUser(
            this.plugins.currentUser.user?.id === nextAuthUserId
              ? this.plugins.currentUser.user
              : null,
          );
          void this.plugins.currentUser.persist().catch(() => undefined);
        }
        void hydrateCurrentUser(this.operationContext(), authUser).catch(
          (error) => {
            this.deps.services.logger.error(
              "Failed to hydrate user after auth change",
              { error },
            );
            this.events.emitDetached({
              type: "authStateChanged",
              user: null,
              hasAuthSession: authUser != null,
            });
          },
        );
      },
    );
    this.registerCleanup(unsubscribe);
  }
  async getCurrentAuthUser(): Promise<AuthUser | null> {
    if (
      this.hasCompletedInitialAuthRead &&
      this.currentAuthUser !== undefined
    ) {
      return this.currentAuthUser;
    }
    const authUser = await this.readAuthUserAfterInitialLinkRestore();
    if (this.hasCompletedInitialAuthRead) {
      this.currentAuthUser = authUser;
    }
    return authUser;
  }
  /**
   * In the web app without a session, the session this browser's sign-in
   * link restores at startup still counts: the read waits for that restore
   * before it reports no session, so a signed-in route never sends the
   * person to sign in. The extension does not wait: holding its startup on
   * that request kept it from opening the onboarding tab after install.
   */
  private async readAuthUserAfterInitialLinkRestore(): Promise<AuthUser | null> {
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (
      authUser != null ||
      this.initialSyncPromise == null ||
      this.getExtensionSessionLinkSide() !== "web"
    ) {
      return authUser;
    }
    // A failed restore is captured in its run and kept in syncState.
    await this.initialSyncPromise.catch(() => undefined);
    return this.deps.services.auth.getCurrentUser();
  }
  async hydrateCurrentUserProfile(): Promise<UserDoc | null> {
    const authUser = await this.getCurrentAuthUser();
    const user = await withUserHydrationTimeout(
      hydrateCurrentUser(this.operationContext(), authUser),
      "Auth current user profile hydration",
    );
    if (authUser && user?.id !== authUser.uid) {
      return null;
    }
    return user;
  }
  async hydrateCurrentUserBootBundle(): Promise<CurrentUserBootResult | null> {
    return hydrateCurrentUserBootBundle(this.operationContext());
  }
  async getCurrentUserMemexHandle(): Promise<{
    userId: string;
    memexHandle: string | null;
  } | null> {
    const authUser = await this.getCurrentAuthUser();
    if (!authUser) {
      return null;
    }
    const result = await this.deps.storage.user.getCurrentUserMemexHandle(
      authUser.uid,
    );
    if (result?.userId !== authUser.uid) {
      return null;
    }
    return result;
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
    const { pendingHydration, user } = this.plugins.currentUser;
    if (pendingHydration != null) {
      return withUserHydrationTimeout(
        pendingHydration,
        "Auth cached current user hydration",
      );
    }
    return user;
  }
  async updateCachedCurrentUserSettings(params: {
    userId: string;
    settings: UserSettings;
  }): Promise<void> {
    return updateStoredUserSettings(this.operationContext(), params);
  }
  async updateCachedCurrentUserOnboardingPath(
    onboardingPath: OnboardingPathDoc,
    expectedUserId?: string,
  ): Promise<void> {
    return updateStoredUserOnboardingPath(
      this.operationContext(),
      onboardingPath,
      expectedUserId,
    );
  }
  async getCurrentUser(
    openIfNotLoggedIn = false,
    options: {
      refreshIfStale?: boolean;
    } = {},
  ) {
    return getCurrentUser(this.operationContext(), openIfNotLoggedIn, options);
  }
  async refreshCurrentUser(openIfNotLoggedIn = false) {
    return refreshCurrentUser(this.operationContext(), openIfNotLoggedIn);
  }
  private async ensureAnonymousUserWithMetadata(
    userMetadata?: Record<string, string | number | boolean | null>,
  ): Promise<UserDoc | null> {
    const existingAuthUser = await this.deps.services.auth.getCurrentUser();
    if (existingAuthUser) {
      const existingUser = await this.getCurrentUser(false);
      if (existingUser) {
        if (existingAuthUser.isAnonymous) {
          const session = await this.deps.services.auth
            .refreshIdToken()
            .catch(() => null);
          await this.plugins.userInitialization.initializeOnce({
            userId: existingAuthUser.uid,
            accessToken: session?.accessToken,
          });
        }
        return existingUser;
      }
      const session = await this.deps.services.auth
        .refreshIdToken()
        .catch(() => null);
      await this.plugins.userInitialization.initializeOnce({
        userId: existingAuthUser.uid,
        accessToken: session?.accessToken,
      });
      const initializedUser = await waitForUserDoc(
        this.operationContext(),
        existingAuthUser,
      );
      if (initializedUser) {
        await commitCurrentUser(this.operationContext(), {
          user: initializedUser,
          authUserId: existingAuthUser.uid,
        });
      }
      return initializedUser;
    }
    const authUser = await this.deps.services.auth.signInAnonymously(
      userMetadata
        ? {
            userMetadata,
          }
        : undefined,
    );
    const session = await this.deps.services.auth
      .refreshIdToken()
      .catch(() => null);
    await this.plugins.userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken: session?.accessToken,
    });
    const user =
      (await readUserDoc(this.operationContext(), authUser)) ??
      (await waitForUserDoc(this.operationContext(), authUser));
    await commitCurrentUser(this.operationContext(), {
      user,
      authUserId: authUser.uid,
    });
    return user;
  }
  async ensureAnonymousUser(): Promise<UserDoc | null> {
    return this.ensureAnonymousUserWithMetadata();
  }
  async ensureLandingDemoUser(): Promise<UserDoc> {
    const existingAuthUser = await this.deps.services.auth.getCurrentUser();
    if (
      existingAuthUser &&
      !existingAuthUser.isAnonymous &&
      !isDemoUserId(existingAuthUser.uid)
    ) {
      const existingUser = await this.getCurrentUser(false);
      if (!existingUser) {
        throw new Error("Current user profile is unavailable");
      }
      return existingUser;
    }
    const authUser = isDemoUserId(existingAuthUser?.uid)
      ? existingAuthUser!
      : await this.deps.services.auth.loginWithCustomToken(
          await this.createLandingDemoSession({
            slug: LANDING_DEMO_DEFAULT_SLUG,
          }),
        );
    const user =
      (await readUserDoc(this.operationContext(), authUser)) ??
      (await waitForUserDoc(this.operationContext(), authUser));
    if (!user) {
      throw new Error("Landing demo user profile is unavailable");
    }
    await commitCurrentUser(this.operationContext(), {
      user,
      authUserId: user.id,
    });
    return user;
  }
  async startLandingDemoConversionOnboarding(params: {
    expectedUserId: string;
  }): Promise<UserDoc> {
    const expectedUserId = params.expectedUserId.trim();
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!expectedUserId || authUser?.uid !== expectedUserId) {
      throw new Error("Landing demo conversion user does not match");
    }
    if (authUser.isAnonymous) {
      throw new Error("Landing demo user must sign up before onboarding");
    }
    const user = await this.deps.storage.user.getUser(authUser.uid);
    if (!user) {
      throw new Error("Landing demo conversion profile is unavailable");
    }
    const onboardingPath = createInitialOnboardingPath();
    await this.deps.storage.user.updateUser(authUser.uid, {
      onboardingPath,
    });
    const convertedUser: UserDoc = {
      ...user,
      onboardingPath,
    };
    await commitCurrentUser(this.operationContext(), {
      user: convertedUser,
      authUserId: authUser.uid,
    });
    return convertedUser;
  }
  async ensureAnonymousUserForSharedInvite(params: { key: string }): Promise<{
    user: UserDoc | null;
    sharedInvite: ResolveSharedInviteOutput;
  }> {
    const sharedInviteKey = params.key.trim();
    if (!sharedInviteKey) {
      throw new Error("Shared invite key is required");
    }
    const existingAuthUser = await this.deps.services.auth.getCurrentUser();
    const authUser =
      existingAuthUser ?? (await this.deps.services.auth.signInAnonymously());
    const session = await this.deps.services.auth
      .refreshIdToken()
      .catch(() => null);
    const initialized = await this.plugins.userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken: session?.accessToken,
      sharedInviteKey,
    });
    if (!initialized.sharedInvite) {
      throw new Error("Shared invite could not be opened");
    }
    const user =
      this.plugins.currentUser.user?.id === authUser.uid
        ? this.plugins.currentUser.user
        : null;
    this.events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: true,
    });
    void withUserHydrationTimeout(
      hydrateCurrentUser(this.operationContext(), authUser),
      "Shared invite anonymous user hydration",
    ).catch((error) => {
      this.deps.services.logger.error(
        "Failed to hydrate anonymous shared invite user",
        { error },
      );
    });
    return {
      user,
      sharedInvite: initialized.sharedInvite,
    };
  }
  async authWithEmailAndPassword(
    email: string,
    password: string,
    method: "login" | "signup",
  ) {
    const clientTimeZone = getClientTimeZone();
    const authUser = await this.deps.services.auth.authWithEmailAndPassword(
      email,
      password,
      method,
      {
        clientTimeZone,
      },
    );
    return this.finishEmailPasswordSignIn(authUser, method, clientTimeZone);
  }
  private async finishEmailPasswordSignIn(
    authUser: AuthUser & { accessToken?: string },
    method: "login" | "signup",
    clientTimeZone = getClientTimeZone(),
  ) {
    const isNewUser =
      method === "signup" || isRecentlyCreatedAuthUser(authUser);
    await this.plugins.userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken: authUser.accessToken ?? undefined,
      clientTimeZone,
    });
    const user = await this.deps.storage.user.getUser(authUser.uid);
    if (!user) {
      throw new Error("Failed to get user");
    }
    await redirectNewUser(this.operationContext(), {
      isNewUser,
      tabId: this.rpcContext?.callingTabId,
      user,
    });
    this.currentAuthUser = authUser;
    await commitCurrentUser(this.operationContext(), {
      user,
      authUserId: authUser.uid,
    });
    return {
      ...user,
      isNewUser,
    };
  }
  private async authenticationAction<T>(
    context: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.deps.services.errorHandling.captureError(error, {
        context,
        errorClass: "red",
      });
      throw error;
    }
  }
  signInWithPasswordOrChallenge(email: string, password: string) {
    return this.authenticationAction("Email sign-in", async () => {
      const first = await this.deps.services.auth.signInWithPasswordOrChallenge(
        email,
        password,
      );
      if ("challenge" in first) return first;
      return {
        user: await this.finishEmailPasswordSignIn(first.user, "login"),
      };
    });
  }
  signInWithSecondFactor(verification: AuthSecondFactorVerification) {
    return this.authenticationAction("Two-factor sign-in", async () => {
      const { user, session } =
        await this.deps.services.auth.signInWithSecondFactor(verification);
      if (!session.providerId)
        return this.finishEmailPasswordSignIn(user, "login");
      const profile = await this.finishProviderSignIn(session, user);
      if (!profile.user)
        throw new Error("The signed-in profile could not be loaded.");
      return { ...profile.user, isNewUser: profile.isNewUser };
    });
  }
  getTwoFactorStatus() {
    return this.authenticationAction("Read two-factor settings", () =>
      this.deps.services.auth.getTwoFactorStatus(),
    );
  }
  enableTwoFactor(password?: string) {
    return this.authenticationAction("Enable two-factor authentication", () =>
      this.deps.services.auth.enableTwoFactor(password),
    );
  }
  verifyTwoFactorEnrollment(code: string) {
    return this.authenticationAction("Verify two-factor enrollment", () =>
      this.deps.services.auth.verifyTwoFactorEnrollment(code),
    );
  }
  disableTwoFactor(password?: string) {
    return this.authenticationAction("Disable two-factor authentication", () =>
      this.deps.services.auth.disableTwoFactor(password),
    );
  }
  resetPasswordWithToken(token: string, password: string) {
    return this.authenticationAction("Reset account password", () =>
      this.deps.services.auth.resetPasswordWithToken(token, password),
    );
  }
  async fetchSignInMethodsForEmail(email: string) {
    return this.deps.services.auth.fetchSignInMethodsForEmail(email);
  }
  async sendPasswordResetEmail(email: string) {
    await this.deps.services.auth.sendPasswordResetEmail(email);
  }
  async updatePassword(password: string) {
    await this.deps.services.auth.updatePassword(password);
  }
  async updateAnonymousEmail(email: string) {
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!authUser?.isAnonymous) {
      throw new Error("Current user is not anonymous");
    }
    await this.deps.services.auth.updateEmail(email);
  }
  async convertAnonymousUserWithEmailAndPassword(
    email: string,
    password: string,
  ): Promise<
    UserDoc & {
      isNewUser?: boolean;
    }
  > {
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!authUser?.isAnonymous) {
      throw new Error("Current user is not anonymous");
    }
    const clientTimeZone = getClientTimeZone();
    const convertedAuthUser =
      await this.deps.services.auth.convertAnonymousUserWithEmailAndPassword(
        email,
        password,
        {
          clientTimeZone,
        },
      );
    if (convertedAuthUser.uid !== authUser.uid) {
      throw new Error("Anonymous conversion changed user id");
    }
    const accessToken =
      convertedAuthUser.accessToken ??
      (await this.deps.services.auth.refreshIdToken()).accessToken;
    await this.plugins.userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken,
      clientTimeZone,
    });
    await this.deps.storage.user.updateUser(authUser.uid, {
      email,
    });
    this.plugins.currentUser.setHydratedAuthUserId(undefined);
    const hydratedAuthUser = {
      ...convertedAuthUser,
      email,
      isAnonymous: false,
    };
    this.currentAuthUser = hydratedAuthUser;
    const user =
      (await readUserDoc(this.operationContext(), hydratedAuthUser)) ??
      (await waitForUserDoc(this.operationContext(), hydratedAuthUser));
    if (!user) {
      throw new Error("Failed to refresh converted anonymous user");
    }
    await commitCurrentUser(this.operationContext(), {
      user,
      authUserId: hydratedAuthUser.uid,
    });
    return {
      ...user,
      isNewUser: false,
    };
  }
  async setCurrentUserEntitlements(
    entitlements: UsageEntitlement | null,
  ): Promise<void> {
    if (!this.plugins.currentUser.user) {
      return;
    }
    await this.setCurrentUserEntitlementsInMemory(entitlements);
  }
  async setCurrentUserEntitlementsInMemory(
    entitlements: UsageEntitlement | null,
  ): Promise<void> {
    if (!this.plugins.currentUser.user) {
      return;
    }
    this.plugins.currentUser.setUser({
      ...this.plugins.currentUser.user,
      entitlements: entitlements ?? undefined,
    });
    await this.plugins.currentUser.persist();
    await this.events.emit({
      type: "authStateChanged",
      user: this.plugins.currentUser.user,
      hasAuthSession: true,
    });
    await this.broadcastCurrentUserEntitlementsToContentScripts(entitlements);
  }
  private async broadcastCurrentUserEntitlementsToContentScripts(
    entitlements: UsageEntitlement | null,
  ): Promise<void> {
    const tabs = await this.deps.extensionBrowser.queryTabs().catch(() => []);
    await Promise.allSettled(
      tabs.flatMap((tab) => {
        if (tab.id == null) {
          return [];
        }
        return (async () => {
          await this.deps
            .contentScriptRpcClient({
              tabId: tab.id,
            })
            .auth.setCurrentUserEntitlements(entitlements);
        })();
      }),
    );
  }
  async signOut() {
    await this.unlinkExtensionSessionForSignOut();
    await this.plugins.currentUser.clear();
    await this.deps.services.auth.signOut();
  }
  // The other side of this browser keeps its own session but must not
  // sign this side in again.
  private async unlinkExtensionSessionForSignOut(): Promise<void> {
    if (!this.getExtensionSessionLinkSide()) {
      return;
    }
    try {
      const authUser = await this.deps.services.auth.getCurrentUser();
      if (authUser && isLinkableAuthUser(authUser)) {
        await this.deps.services.auth.unlinkExtensionSession();
      }
    } catch (error) {
      this.deps.services.errorHandling.captureError(error, {
        context: "Sign out: remove the extension sign-in link",
        errorClass: "red",
      });
      throw error;
    }
  }
  async deleteAccount() {
    await this.deps.services.cloudFunctions.call("delete-user-account", {});
    await this.plugins.currentUser.clear();
  }
  private async loginWithOAuth(
    requestingTabId: number,
    providerId: OAuthProviderId,
    payload: AuthSessionPayload,
    _options?: Pick<OAuthRequestOptions, "skipGoogleYoutubeAutoImport">,
  ) {
    const { services } = this.deps;
    try {
      const authUser = await services.auth.loginWithOAuth(providerId, payload);
      const isNewUser = isRecentlyCreatedAuthUser(authUser);
      await this.plugins.userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: authUser.accessToken ?? undefined,
        providerId,
        providerToken: payload.providerToken,
      });
      const user = await this.deps.storage.user.getUser(authUser.uid);
      if (!user) {
        throw new Error("Failed to get user");
      }
      await redirectNewUser(this.operationContext(), {
        isNewUser,
        tabId: requestingTabId,
        user,
      });
      await this.deps
        .optionsScriptRpcClient({
          tabId: requestingTabId,
        })
        .auth.handleOAuthSuccess({
          newUserLandingUrl: isNewUser
            ? getNewUserLandingUrl({
                onboardingPath: user.onboardingPath,
              })
            : null,
        });
      this.pendingOAuthResolvable?.resolve({
        isNewUser,
      });
    } catch (e) {
      this.pendingOAuthResolvable?.reject(
        e instanceof Error ? e : new Error(String(e)),
      );
    } finally {
      this.pendingOAuthResolvable = null;
      this.pendingOAuthOptions = null;
    }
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
      // through setupAuthChangeListener().
    }
    if (this.pendingOAuthResolvable) {
      this.pendingOAuthResolvable.reject(new Error("OAuth request cancelled"));
    }
    this.pendingOAuthResolvable = resolvablePromise();
    this.pendingOAuthOptions = options ?? null;
    this.setState({
      pendingOAuthTabId: this.rpcContext?.callingTabId ?? null,
      pendingOAuthProvider: provider,
    });
    const focusPopup = (win: AuthBrowserWindow) => {
      if (win.type === "popup") {
        this.deps.extensionBrowser
          .updateWindow(win.id!, {
            focused: true,
            drawAttention: true,
          })
          .catch(() => {});
        this.deps.extensionBrowser.removeWindowOpenedListener(focusPopup);
      }
    };

    if (this.deps.extensionBrowser.hasWindowOpenedEvent()) {
      this.deps.extensionBrowser.addWindowOpenedListener(focusPopup);
    }

    // Remove listener after 30 seconds if no popup appeared (safety cleanup)
    const timeoutId = setTimeout(() => {
      if (this.deps.extensionBrowser.hasWindowOpenedEvent()) {
        this.deps.extensionBrowser.removeWindowOpenedListener(focusPopup);
      }
    }, 30000);
    try {
      await this.createOffscreenDocument(provider, options);
    } catch (error) {
      this.deps.services.logger.error(
        "BACKGROUND: Error creating offscreen document",
        { error },
      );
      clearTimeout(timeoutId);
      if (this.deps.extensionBrowser.hasWindowOpenedEvent()) {
        this.deps.extensionBrowser.removeWindowOpenedListener(focusPopup);
      }
      this.deps.services.logger.error("Error creating offscreen document", {
        error,
      });
      this.setState({
        pendingOAuthTabId: null,
        pendingOAuthProvider: null,
      });
      this.pendingOAuthOptions = null;
      throw error;
    }
    return this.pendingOAuthResolvable;
  }
  async linkOAuthIdentity(
    provider: OAuthProviderId,
    options?: OAuthRequestOptions,
  ): Promise<{
    url?: string;
  } | void> {
    const authUser = await this.deps.services.auth.getCurrentUser();
    if (!authUser) {
      return this.requestOAuth(provider, options);
    }
    return this.deps.services.auth.linkOAuthIdentity(provider, options);
  }
  private setupOffscreenOAuthListener(): void {
    const unsubscribe =
      this.deps.services.webExtension.addRuntimeMessageListener(
        (message: OffscreenAuthResponseMessage) => {
          if (
            message?.type === "MEMEX_OFFSCREEN_AUTH_RESULT" ||
            message?.type === "MEMEX_OFFSCREEN_AUTH_ERROR"
          ) {
            const oauthMessage = message;
            if (this.state.pendingOAuthProvider === null) {
              this.deps.services.logger.error(
                "Received OAuth result but no pending request",
              );
              return false;
            }
            if (
              this.state.pendingOAuthProvider &&
              oauthMessage.provider !== this.state.pendingOAuthProvider
            ) {
              this.deps.services.logger.warn(
                "Received offscreen auth message for unexpected provider",
                {
                  provider: oauthMessage.provider,
                  expectedProvider: this.state.pendingOAuthProvider,
                },
              );
            }
            const tabId = this.state.pendingOAuthTabId ?? undefined;
            if (tabId == null) {
              return false;
            }
            const expectedProvider = this.state.pendingOAuthProvider;
            this.setState({
              pendingOAuthTabId: null,
              pendingOAuthProvider: null,
            });
            const provider =
              oauthMessage.provider ?? expectedProvider ?? "google";
            if (
              oauthMessage.type === "MEMEX_OFFSCREEN_AUTH_RESULT" &&
              oauthMessage.credential
            ) {
              this.loginWithOAuth(
                tabId,
                provider,
                oauthMessage.credential,
                this.pendingOAuthOptions ?? undefined,
              );
            } else {
              const error =
                "error" in oauthMessage
                  ? oauthMessage.error
                  : {
                      message: "Unknown error occurred",
                    };
              if (oauthMessage.type === "MEMEX_OFFSCREEN_AUTH_ERROR") {
                error.message = "Invalid response message structure";
              }
              this.deps
                .optionsScriptRpcClient({
                  tabId,
                })
                .auth.handleOAuthError(provider, error);
              this.pendingOAuthResolvable?.reject(
                new Error(error.message || "OAuth error"),
              );
              this.pendingOAuthResolvable = null;
              this.pendingOAuthOptions = null;
            }
            return false;
          }
        },
      );
    this.registerCleanup(unsubscribe);
  }
  private async createOffscreenDocument(
    provider: OAuthProviderId,
    options?: OAuthRequestOptions,
  ): Promise<void> {
    await this.deps.extensionBrowser.ensureOffscreenRuntime();
    const response =
      await this.deps.services.webExtension.sendRuntimeMessage<OffscreenAuthStartResponse>(
        {
          message: {
            type: MEMEX_OFFSCREEN_AUTH_START,
            provider,
            ...(options?.scopes
              ? {
                  scopes: options.scopes,
                }
              : {}),
          },
        },
      );
    if (response?.ok !== true) {
      throw new Error(
        response?.error ??
          "The extension authentication runtime did not respond.",
      );
    }
  }
  private getExtensionSessionLinkSide(): "web" | "extension" | null {
    if (this.deps.disableExtensionAuthSync) {
      return null;
    }
    if (this.deps.isWebApp) {
      // The link cookie is first-party: the web app uses it only where
      // it shares the instance origin (hosted and self-hosted, not a
      // local dev server on another port).
      return typeof window !== "undefined" &&
        new URL(getApiUrl()).origin === window.location.origin
        ? "web"
        : null;
    }
    if (this.deps.isObsidian) {
      return null;
    }
    return this.deps.extensionBrowser.hasCompletedNavigationEvent()
      ? "extension"
      : null;
  }
  // The web app and the extension sign each other in through the
  // instance's sign-in link (see extension-session-link in common).
  private async setupExtensionSessionLink(): Promise<void> {
    const side = this.getExtensionSessionLinkSide();
    if (!side) {
      this.setState({
        syncState: "success",
      });
      return;
    }
    if (side === "extension") {
      const detach = attachExtensionSessionLinkNavigationListener(
        (navigation) => {
          void this.handleExtensionSessionLinkNavigation(navigation);
        },
      );
      if (detach) {
        this.registerCleanup(detach);
      }
    }
    this.registerCleanup(
      this.deps.services.auth.onAuthStateChanged(() => {
        // Failures are captured and kept in syncState.
        void this.reconcileExtensionSessionLink().catch(() => undefined);
      }),
    );
    await this.reconcileExtensionSessionLink();
  }
  private async handleExtensionSessionLinkNavigation(
    navigation: ExtensionSessionLinkNavigation,
  ): Promise<void> {
    try {
      const { getActiveBackendProfile } =
        await import("@/features/self-hosting/extension/backend-profiles");
      const { discovery } = await getActiveBackendProfile();
      const origin = new URL(navigation.url).origin;
      if (
        origin !== new URL(discovery.publicOrigin).origin &&
        origin !== new URL(discovery.appUrl).origin
      ) {
        return;
      }
    } catch (error) {
      this.deps.services.errorHandling.captureError(error, {
        context: "Extension sign-in link: match instance navigation",
        errorClass: "yellow",
      });
      return;
    }
    // Failures are captured and kept in syncState.
    await this.reconcileExtensionSessionLink(navigation).catch(() => undefined);
  }
  private extensionSessionLinkRun: Promise<void> | null = null;
  private isExtensionSessionLinkRunRequested = false;
  private pendingExtensionSessionLinkNavigation: ExtensionSessionLinkNavigation | null =
    null;
  /** Runs one reconciliation at a time, and once more for requests made meanwhile. */
  private reconcileExtensionSessionLink(
    navigation: ExtensionSessionLinkNavigation | null = null,
  ): Promise<void> {
    this.isExtensionSessionLinkRunRequested = true;
    this.pendingExtensionSessionLinkNavigation =
      navigation ?? this.pendingExtensionSessionLinkNavigation;
    if (!this.extensionSessionLinkRun) {
      this.extensionSessionLinkRun = (async () => {
        let failure: { error: unknown } | null = null;
        try {
          while (this.isExtensionSessionLinkRunRequested) {
            this.isExtensionSessionLinkRunRequested = false;
            const nextNavigation = this.pendingExtensionSessionLinkNavigation;
            this.pendingExtensionSessionLinkNavigation = null;
            try {
              await this.runExtensionSessionLinkReconciliation(nextNavigation);
              failure = null;
            } catch (error) {
              failure = { error };
            }
          }
        } finally {
          this.extensionSessionLinkRun = null;
        }
        if (failure) {
          throw failure.error;
        }
      })();
    }
    return this.extensionSessionLinkRun;
  }
  /**
   * Without a session, sign in through this browser's link. With a session
   * this client has not linked yet (a new sign-in), record it as the link.
   */
  private async runExtensionSessionLinkReconciliation(
    navigation: ExtensionSessionLinkNavigation | null,
  ): Promise<void> {
    const { auth } = this.deps.services;
    this.setState({
      syncState: "running",
    });
    try {
      const sessionId = await auth.getCurrentSessionId();
      if (!sessionId) {
        const restored = await auth.restoreLinkedExtensionSession();
        if (restored) {
          const restoredSessionId = await auth.getCurrentSessionId();
          if (restoredSessionId) {
            await this.deps.extensionSessionLinkStorage.setLinkedSessionId(
              restoredSessionId,
            );
          }
          await this.plugins.userInitialization.initializeOnce({
            userId: restored.user.uid,
            accessToken: restored.session.accessToken,
          });
          if (navigation) {
            await this.activateExistingGetStartedTab({
              sourceTabId: navigation.tabId,
              sourceTabUrl: navigation.url,
            });
          }
        }
      } else if (
        sessionId !==
        (await this.deps.extensionSessionLinkStorage.getLinkedSessionId())
      ) {
        const authUser = await auth.getCurrentUser();
        if (authUser && isLinkableAuthUser(authUser)) {
          await auth.linkExtensionSession();
        }
        await this.deps.extensionSessionLinkStorage.setLinkedSessionId(
          sessionId,
        );
        if (
          this.getExtensionSessionLinkSide() === "extension" &&
          authUser &&
          isLinkableAuthUser(authUser)
        ) {
          await this.handoffExtensionOnboardingTabsAfterExtensionSignIn();
        }
      }
      this.setState({
        syncState: "success",
      });
    } catch (error) {
      this.setState({
        syncState: "error",
      });
      this.deps.services.errorHandling.captureError(error, {
        context: "Extension sign-in link",
        errorClass: "yellow",
      });
      throw error;
    }
  }
  private async handoffExtensionOnboardingTabsAfterExtensionSignIn(): Promise<void> {
    if (
      !this.deps.extensionBrowser.hasTabs() ||
      !this.deps.extensionBrowser.hasTabMethod("query") ||
      !this.deps.extensionBrowser.hasTabMethod("update") ||
      this.extensionOnboardingHandoffInProgress
    ) {
      return;
    }
    const onboardingTabs = (
      await this.deps.extensionBrowser.queryTabs()
    ).filter((tab) => {
      const tabUrl = tab.url ?? tab.pendingUrl;
      return (
        tab.id != null &&
        typeof tabUrl === "string" &&
        (isMemexPage(tabUrl) || isMemexGetStartedPage(tabUrl)) &&
        this.isExtensionOnboardingEntryUrl(tabUrl)
      );
    });
    if (onboardingTabs.length === 0) {
      return;
    }
    this.extensionOnboardingHandoffInProgress = true;
    try {
      const handoff = await this.resolveOnboardingHandoff();
      if (!handoff.url) {
        return;
      }
      const [primaryTab, ...extraTabs] = onboardingTabs;
      if (primaryTab?.id != null) {
        await this.deps.extensionBrowser.updateTab(primaryTab.id, {
          url: handoff.url,
        });
      }
      if (
        this.deps.extensionBrowser.hasTabMethod("remove") &&
        extraTabs.length > 0
      ) {
        await Promise.allSettled(
          extraTabs
            .filter((tab): tab is typeof tab & { id: number } => tab.id != null)
            .map((tab) => this.deps.extensionBrowser.removeTab(tab.id)),
        );
      }
    } catch (error) {
      this.deps.services.errorHandling.captureError(error, {
        context: "Extension onboarding tab handoff after sign-in",
        errorClass: "yellow",
      });
    } finally {
      this.extensionOnboardingHandoffInProgress = false;
    }
  }
  private async activateExistingGetStartedTab(params: {
    sourceTabId: number | null;
    sourceTabUrl: string | null;
  }) {
    const sourceTabId = params.sourceTabId;
    if (
      sourceTabId == null ||
      !this.deps.extensionBrowser.hasTabs() ||
      !this.deps.extensionBrowser.hasTabMethod("query") ||
      !this.deps.extensionBrowser.hasTabMethod("remove")
    ) {
      return;
    }
    let sourceTabUrl = params.sourceTabUrl;
    if (this.deps.extensionBrowser.hasTabMethod("get")) {
      let sourceTab: {
        url?: string;
        pendingUrl?: string;
      } | null = null;
      try {
        sourceTab = await this.deps.extensionBrowser.getTab(sourceTabId);
      } catch {
        return;
      }
      sourceTabUrl = sourceTab?.url ?? sourceTab?.pendingUrl ?? sourceTabUrl;
    }
    if (
      !sourceTabUrl ||
      (!isMemexPage(sourceTabUrl) && !isMemexGetStartedPage(sourceTabUrl))
    ) {
      return;
    }
    const getStartedTabs = (
      await this.deps.extensionBrowser.queryTabs()
    ).filter((tab) => {
      const tabUrl = tab.url ?? tab.pendingUrl;
      return (
        tab.id != null &&
        typeof tabUrl === "string" &&
        isMemexGetStartedPage(tabUrl)
      );
    });
    const extensionOnboardingRequested =
      this.isExtensionOnboardingEntryUrl(sourceTabUrl) ||
      getStartedTabs.some((tab) =>
        this.isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? ""),
      );
    if (
      !extensionOnboardingRequested ||
      this.extensionOnboardingHandoffInProgress
    ) {
      return;
    }
    this.extensionOnboardingHandoffInProgress = true;
    try {
      const handoff = await this.resolveOnboardingHandoff();
      if (!handoff.url) {
        return;
      }
      if (handoff.keepGetStartedTab) {
        const getStartedTab =
          getStartedTabs.find((tab) => tab.id === sourceTabId) ??
          getStartedTabs.find((tab) =>
            this.isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? ""),
          ) ??
          getStartedTabs[0];
        const targetTabId = getStartedTab?.id ?? sourceTabId;
        if (this.deps.extensionBrowser.hasTabMethod("update")) {
          await this.deps.extensionBrowser.updateTab(targetTabId, {
            active: true,
            ...(getStartedTab != null &&
            this.isExtensionOnboardingEntryUrl(
              getStartedTab.url ?? getStartedTab.pendingUrl ?? "",
            )
              ? {}
              : {
                  url: handoff.url,
                }),
          });
          if (
            getStartedTab?.windowId != null &&
            this.deps.extensionBrowser.hasWindowUpdate()
          ) {
            await this.deps.extensionBrowser
              .updateWindow(getStartedTab.windowId, {
                focused: true,
              })
              .catch(() => {});
          }
        }
        const tabsToClose =
          targetTabId === sourceTabId ||
          !this.isExtensionOnboardingEntryUrl(sourceTabUrl)
            ? []
            : [sourceTabId];
        await Promise.allSettled(
          tabsToClose.map((tabId) =>
            this.deps.extensionBrowser.removeTab(tabId),
          ),
        );
        return;
      }
      if (!this.deps.extensionBrowser.hasTabMethod("create")) {
        return;
      }
      const onboardingTab = await this.deps.extensionBrowser.createTab({
        url: handoff.url,
        active: true,
      });
      if (
        onboardingTab.windowId != null &&
        this.deps.extensionBrowser.hasWindowUpdate()
      ) {
        await this.deps.extensionBrowser
          .updateWindow(onboardingTab.windowId, {
            focused: true,
          })
          .catch(() => {});
      }
      const tabsToClose = new Set<number>();
      for (const tab of getStartedTabs) {
        if (
          tab.id != null &&
          this.isExtensionOnboardingEntryUrl(tab.url ?? tab.pendingUrl ?? "")
        ) {
          tabsToClose.add(tab.id);
        }
      }
      if (this.isExtensionOnboardingEntryUrl(sourceTabUrl)) {
        tabsToClose.add(sourceTabId);
      }
      await Promise.allSettled(
        [...tabsToClose].map((tabId) =>
          this.deps.extensionBrowser.removeTab(tabId),
        ),
      );
    } catch (error) {
      this.deps.services.logger.error(
        "Failed to open onboarding handoff tab after auth sync",
        { error },
      );
    } finally {
      this.extensionOnboardingHandoffInProgress = false;
    }
  }
  private isExtensionOnboardingEntryUrl(url: string): boolean {
    try {
      return (
        new URL(url).searchParams.get(EXTENSION_ONBOARDING_QUERY_PARAM) === "1"
      );
    } catch {
      return false;
    }
  }
  private async resolveOnboardingHandoff(): Promise<{
    url: string | null;
    keepGetStartedTab: boolean;
  }> {
    const user = await this.refreshCurrentUser();
    const onboardingPath = user?.onboardingPath;
    if (!user || !onboardingPath) {
      return {
        url: getMemexUrl(`/get-started?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`),
        keepGetStartedTab: true,
      };
    }
    const now = new Date().toISOString();
    const { syncOnboardingExtensionState } =
      await import("@app/common/features/onboarding/flow");
    const syncedPath = syncOnboardingExtensionState({
      path: onboardingPath,
      extensionInstalled: true,
      now,
    });
    if (
      syncedPath.status === "in_progress" &&
      syncedPath.progress.onboarding_complete == null
    ) {
      syncedPath.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] ??= now;
    }
    const didSync =
      JSON.stringify(syncedPath) !== JSON.stringify(onboardingPath);
    if (didSync) {
      await this.deps.storage.user.updateUser(user.id, {
        onboardingPath: syncedPath,
      });
      const syncedUser = {
        ...user,
        onboardingPath: syncedPath,
      };
      await commitCurrentUser(this.operationContext(), {
        user: syncedUser,
      });
    }
    const nextPath = didSync ? syncedPath : onboardingPath;
    return {
      url: await this.resolveOnboardingPathUrl(nextPath),
      keepGetStartedTab: this.shouldKeepGetStartedTab(nextPath),
    };
  }
  private async resolveOnboardingPathUrl(
    path: OnboardingPathDoc,
  ): Promise<string | null> {
    if (this.shouldKeepGetStartedTab(path)) {
      return getMemexUrl(`/get-started?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`);
    }
    if (
      path.status !== "in_progress" ||
      path.progress.onboarding_complete != null
    ) {
      return getMemexUrl("/dashboard");
    }
    const runtime = {
      platform: "desktop" as const,
      extensionInstalled: true,
    };
    const { getCurrentOnboardingStepId, getOnboardingStepEntryUrl } =
      await import("@app/common/features/onboarding/flow");
    const currentStepId = getCurrentOnboardingStepId(path, runtime);
    const entryUrl = getOnboardingStepEntryUrl(path, currentStepId, runtime);
    if (entryUrl == null) {
      return getMemexUrl("/dashboard");
    }
    const target = new URL(entryUrl, getMemexUrl("/"));
    return isMemexUrl(target.toString())
      ? getMemexUrl(`${target.pathname}${target.search}${target.hash}`)
      : target.toString();
  }
  private shouldKeepGetStartedTab(path: OnboardingPathDoc): boolean {
    return (
      path.status === "in_progress" &&
      path.progress.onboarding_complete == null &&
      path.progress.questionnaire == null
    );
  }
}
