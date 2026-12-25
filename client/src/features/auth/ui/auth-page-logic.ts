import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AuthPageProps as CommonAuthPageProps } from "@/features/auth/ui";
import type {
  AuthMethod,
  AuthUser,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import { readTokenUserId } from "./email-form-operations";
import {
  type AuthPageRuntimeConfig,
  getAuthPageRuntimeConfig,
  readBrowserParams,
  resolveMobileOAuthCallbackUrl,
} from "./runtime";
import { Logic } from "@app/common/features/core/logic/logic";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { AuthSuccessPayload } from "@/features/auth/ui/logic-types";
import { withConnectInstanceApproval } from "./connect-instance-sign-in";
import { getOAuthOptions } from "./oauth-callback-options";
import { isEmulator } from "@/features/core/utils/env";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { isLocalMemexWebRuntime } from "@/features/core/utils/memex-url-utils";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import {
  MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
  MOBILE_OAUTH_RESULT_EVENT_TYPE,
} from "@app/common/features/auth/types";
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from "@/features/auth/ui/mobile-auth-session-bridge";
import {
  getClientPublicEndpoints,
  getMemexWebRuntimeConfig,
} from "@/features/core/utils/api-url";
import {
  requestHostedPopupOAuth,
  startHostedPopupOAuth,
} from "./hosted-oauth-popup-operations";
import { createInstanceAdminSetup } from "./instance-admin-setup-operations";
import {
  handleMobileOAuthResult,
  requestMobileOAuth,
} from "./mobile-oauth-operations";
import { toError } from "@/features/auth/utils/to-error";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
  AuthPageRuntimeDependencies,
  PendingMobileOAuthRequest,
} from "./auth-page-logic-types";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
export type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
} from "./auth-page-logic-types";

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
export class AuthPageLogic extends Logic<
  AuthPageRuntimeDependencies,
  AuthPageLogicState
> {
  private readonly pendingMobileOAuthRequest: {
    current: PendingMobileOAuthRequest | null;
  } = { current: null };
  private readonly pendingHostedOAuthPopup: { current: Window | null } = {
    current: null,
  };
  private readonly selfHostedRuntime = getMemexWebRuntimeConfig();
  private readonly endpoints = getClientPublicEndpoints();
  private readonly subscriptionOAuthProviders = this.selfHostedRuntime
    ? (["chatgpt", "claude", "grok"] as const).filter((provider) =>
        this.selfHostedRuntime?.capabilities.oauthProviders?.includes(provider),
      )
    : this.deps.services.authPageBuildConfig.subscriptionOAuthProviders;
  private readonly chatgptLogin = this.subscriptionOAuthProviders.includes(
    "chatgpt",
  )
    ? this.deps.subscriptionLogins.createChatgptLogin({
        origin: this.endpoints.providerRuntimeUrl,
      })
    : undefined;
  private readonly claudeLogin = this.subscriptionOAuthProviders.includes(
    "claude",
  )
    ? this.deps.subscriptionLogins.createClaudeLogin({
        origin: this.endpoints.providerRuntimeUrl,
      })
    : undefined;
  private readonly grokLogin = this.subscriptionOAuthProviders.includes("grok")
    ? this.deps.subscriptionLogins.createGrokLogin({
        origin: this.endpoints.providerRuntimeUrl,
      })
    : undefined;
  constructor(deps: AuthPageRuntimeDependencies) {
    super({
      deps,
      initialState: {
        themePreference:
          deps.themePreference.state.colorThemePreference ?? "system",
        supportChatState: "pristine",
        supportChatError: null,
        startHostedPopupState: "pristine",
        startHostedPopupError: null,
      },
    });
  }
  protected async onInitialize(): Promise<void> {
    this.setupMobileOAuthResultListener();
    void this.executeTask("startHostedPopup", () =>
      startHostedPopupOAuth({
        auth: this.deps.bgModules.auth,
        getSignal: () => this.signal,
        getRuntimeConfig: () => this.getRuntimeConfig(),
        signIn: this.signInWithOAuth,
        reportError: (error, context) => this.reportError(error, context),
      }),
    );
    this.registerCleanup(
      this.deps.themePreference.subscribe(() => {
        this.setState({
          themePreference:
            this.deps.themePreference.state.colorThemePreference ?? "system",
        });
      }),
    );
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
    ) {
      let readyTimer: ReturnType<typeof setTimeout> | null = null;
      const frameId = window.requestAnimationFrame(() => {
        readyTimer = setTimeout(() => {
          readyTimer = null;
          this.currentInputs.uiCapabilities.auth.postAuthWebViewReady();
        }, 0);
      });
      this.registerCleanup(() => {
        window.cancelAnimationFrame(frameId);
        if (readyTimer != null) {
          clearTimeout(readyTimer);
          readyTimer = null;
        }
      });
    }
  }
  protected async onCleanup(): Promise<void> {
    this.teardownMobileOAuthResultListener();
    this.pendingHostedOAuthPopup.current?.close();
    this.pendingHostedOAuthPopup.current = null;
  }
  selectThemePreference = (themePreference: UIThemePreference) => {
    void this.deps.themePreference.setPreference(themePreference);
  };
  getAuthPageProps(props = this.currentInputs): CommonAuthPageProps {
    const runtimeConfig = this.getRuntimeConfig(props.uiCapabilities.auth);
    const locationSearch =
      typeof window === "undefined" ? "" : window.location.search;
    const mobileOAuthCallbackUrl =
      resolveMobileOAuthCallbackUrl(locationSearch);
    const hasInstalledExtension =
      runtimeConfig.shouldEnableExtensionPreflight &&
      hasMemexExtensionInjection();
    return {
      logger: this.deps.services.logger,
      authService: withConnectInstanceApproval(
        this.currentInputs.connectInstanceApproval,
        this.getAuthService(runtimeConfig),
      ),
      chatgptLogin: this.chatgptLogin,
      claudeLogin: this.claudeLogin,
      grokLogin: this.grokLogin,
      logoSrc:
        props.logoSrc ?? this.deps.services.icons.getIconURL("memexLogo"),
      logoShape: props.logoShape,
      title: props.title,
      embedded: props.embedded,
      framed: runtimeConfig.isFramedConnectPage,
      onHelpClick: this.openSupportChat,
      oauthProviders: runtimeConfig.oauthProviders,
      disableSuccessState:
        props.disableSuccessState ||
        runtimeConfig.oauthMode === "mobile-bridge",
      onSuccess: this.handleSuccess,
      instanceAdminSetup: this.instanceAdminSetup,
      oauthMode: runtimeConfig.oauthMode,
      providerLeavesGuest: runtimeConfig.shouldUseHostedPopup,
      mobileOAuthBridge:
        runtimeConfig.oauthMode === "mobile-bridge"
          ? {
              requestOAuth: (providerId) =>
                Effect.runPromise(
                  requestMobileOAuth({
                    providerId,
                    returnUrl: mobileOAuthCallbackUrl,
                    auth: this.deps.bgModules.auth,
                    nativeAuthBridge: this.deps.services.nativeAuthBridge,
                    pendingRequest: this.pendingMobileOAuthRequest,
                    getSignal: () => this.signal,
                  }),
                ),
            }
          : undefined,
      preflight: runtimeConfig.shouldEnableExtensionPreflight
        ? {
            hasInstalledExtension,
            waitForExtensionSyncIfInstalled: async () => {
              if (!hasInstalledExtension) {
                return;
              }
              await this.deps.bgModules.auth.waitForSync();
            },
            // The web app checks its session when it starts.
            checkStoredSession: this.deps.services.authPageBuildConfig.isWebApp
              ? undefined
              : () => this.deps.bgModules.auth.checkStoredSession(),
            subscribeMigrationState: (cb) =>
              this.deps.bgModules.auth.events.listen((event) => {
                if (event.type === "migrationStateChanged") {
                  cb(event.state);
                }
              }),
            subscribeAuthState: (cb) =>
              this.deps.bgModules.auth.events.listen((event) => {
                if (event.type === "authStateChanged") {
                  cb(event.hasAuthSession);
                }
              }),
          }
        : undefined,
    };
  }
  /** A self-hosted instance without an admin account asks for that account instead of a sign-in. */
  private readonly instanceAdminSetup: CommonAuthPageProps["instanceAdminSetup"] =
    this.selfHostedRuntime &&
    this.selfHostedRuntime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
      ? createInstanceAdminSetup({
          service: this.deps.services.adminUpdate,
          publicOrigin: this.selfHostedRuntime.publicOrigin,
          getSignal: () => this.signal,
          reportError: (error, context) => this.reportError(error, context),
        })
      : undefined;
  private getRuntimeConfig(
    authCapabilities = this.currentInputs.uiCapabilities.auth,
  ): AuthPageRuntimeConfig {
    return getAuthPageRuntimeConfig({
      ...readBrowserParams(authCapabilities.getNativeHostEnvironment),
      isLocalRuntime: isLocalMemexWebRuntime(),
      isEmulator: isEmulator(this.deps.services.runtimeConfig),
      isSelfHostedRuntime: Boolean(this.selfHostedRuntime),
      subscriptionOAuthProviders: this.subscriptionOAuthProviders,
      instanceOAuthProviders:
        this.selfHostedRuntime?.capabilities.oauthProviders,
    });
  }
  private getAuthService(
    runtimeConfig: AuthPageRuntimeConfig,
  ): CommonAuthPageProps["authService"] {
    return {
      authWithEmailAndPassword: (email, password, method) =>
        Effect.runPromise(
          this.signInWithEmail({ email, password, method, runtimeConfig }),
        ),
      sendPasswordResetEmail: (email) =>
        this.deps.bgModules.auth.sendPasswordResetEmail(email),
      updatePassword: (password, params) =>
        this.deps.bgModules.auth.updatePassword(password, params),
      fetchSignInMethodsForEmail: (email) =>
        this.deps.bgModules.auth.fetchSignInMethodsForEmail(email),
      signInWithOAuth: (providerId) =>
        this.signInWithOAuth(providerId, runtimeConfig),
      getSubscriptionLoginUrl: (providerId) =>
        this.getSubscriptionLoginUrl(providerId, runtimeConfig),
      getCurrentUser: () => this.deps.bgModules.auth.getCurrentAuthUser(),
      readSessionUserId: () => readTokenUserId(this.deps.bgModules.auth),
    };
  }
  /** Rule W: a submitted sign-in and its failure report finish also when the page closes. */
  private signInWithEmail({
    email,
    password,
    method,
    runtimeConfig,
  }: {
    email: string;
    password: string;
    method: AuthMethod;
    runtimeConfig: AuthPageRuntimeConfig;
  }): Effect.Effect<AuthSuccessPayload, unknown> {
    const { auth } = this.deps.bgModules;
    return Effect.gen({ self: this }, function* () {
      const currentUser = yield* Effect.tryPromise({
        try: () => auth.getCurrentAuthUser(),
        catch: (error) => error,
      });
      const user = yield* Effect.tryPromise({
        try: () =>
          method === "signup" && currentUser?.isAnonymous
            ? auth.convertAnonymousUserWithEmailAndPassword(email, password)
            : auth.authWithEmailAndPassword(email, password, method),
        catch: (error) => error,
      });
      yield* this.syncMobileAuthSession(runtimeConfig);
      return { isNewUser: user.isNewUser, user };
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => this.reportError(error, "Email sign-in")),
      ),
      Effect.uninterruptible,
    );
  }
  /** A page that closed during the user read starts no sign-in. */
  private readUserForSignIn() {
    const { signal } = this;
    const { auth } = this.deps.bgModules;
    return Effect.gen(function* () {
      const user = yield* request(() => auth.getCurrentAuthUser());
      return signal.aborted
        ? yield* Effect.fail(new Error("Sign-in was cancelled"))
        : user;
    });
  }
  private startOAuth({
    providerId,
    user,
    skipBrowserRedirect,
  }: {
    providerId: OAuthProviderId;
    user: AuthUser | null;
    skipBrowserRedirect?: true;
  }) {
    const { auth } = this.deps.bgModules;
    return request(async () => {
      const options = {
        ...getOAuthOptions({
          providerId,
          authUrl: this.endpoints.authUrl,
          requestedRedirect: this.currentInputs.oauthRedirectTo,
          isWebApp: this.deps.services.authPageBuildConfig.isWebApp,
        }),
        ...(skipBrowserRedirect && { skipBrowserRedirect }),
      };
      // The person can need minutes. The offscreen page limits the wait.
      const noLimit = { timeoutMs: 0 };
      return user?.isAnonymous
        ? auth.linkOAuthIdentity(
            providerId,
            { ...options, userId: user.uid },
            noLimit,
          )
        : auth.requestOAuth(providerId, options, noLimit);
    });
  }
  /**
   * The authorize URL for a ChatGPT, Claude or Grok login, so the page can
   * run its redirects in a frame instead of navigating. Null where the
   * hosted popup handles the login.
   */
  private getSubscriptionLoginUrl(
    providerId: OAuthProviderId,
    runtimeConfig: AuthPageRuntimeConfig,
  ): Promise<string | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        // The frame can only read the hash when the login returns to this origin.
        if (
          runtimeConfig.shouldUseHostedPopup ||
          !this.deps.services.authPageBuildConfig.isWebApp
        ) {
          return null;
        }
        const user = yield* this.readUserForSignIn();
        const result = yield* this.startOAuth({
          providerId,
          user,
          skipBrowserRedirect: true,
        });
        return (
          result?.url ??
          (yield* Effect.fail(
            new Error("Could not start the sign-in. Please try again."),
          ))
        );
      }),
    );
  }
  private signInWithOAuth = (
    providerId: OAuthProviderId,
    runtimeConfig: AuthPageRuntimeConfig,
  ): Promise<AuthSuccessPayload | undefined> =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const user = yield* this.readUserForSignIn();
        const result = yield* runtimeConfig.shouldUseHostedPopup
          ? requestHostedPopupOAuth({
              providerId,
              endpoints: this.endpoints,
              auth: this.deps.bgModules.auth,
              userId: user?.uid,
              isExtensionPage: runtimeConfig.isExtensionPage,
              pendingPopup: this.pendingHostedOAuthPopup,
            })
          : this.startOAuth({ providerId, user });
        return result && "isNewUser" in result
          ? { isNewUser: result.isNewUser }
          : undefined;
      }),
    );
  private setupMobileOAuthResultListener(): void {
    this.teardownMobileOAuthResultListener();
    if (
      this.getRuntimeConfig().oauthMode !== "mobile-bridge" ||
      typeof window === "undefined"
    ) {
      return;
    }
    window.addEventListener(
      MOBILE_OAUTH_RESULT_EVENT_TYPE,
      this.handleMobileOAuthResult as EventListener,
      {
        signal: this.signal,
      },
    );
    if (
      new URLSearchParams(window.location.search).get("resumeNativeOAuth") ===
      "1"
    ) {
      const payload = JSON.stringify({
        type: MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
      });
      void this.deps.services.nativeAuthBridge
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
        .postMessage(payload)
        .catch(this.handleResumedOAuthFailure);
    }
  }
  private teardownMobileOAuthResultListener(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener(
        MOBILE_OAUTH_RESULT_EVENT_TYPE,
        this.handleMobileOAuthResult as EventListener,
      );
    }
    if (this.pendingMobileOAuthRequest.current) {
      this.pendingMobileOAuthRequest.current.reject(
        new Error("Mobile OAuth request cancelled"),
      );
      this.pendingMobileOAuthRequest.current = null;
    }
  }
  private readonly handleMobileOAuthResult = (event: Event): void =>
    handleMobileOAuthResult({
      event,
      auth: this.deps.bgModules.auth,
      pendingRequest: this.pendingMobileOAuthRequest,
      getSignal: () => this.signal,
      syncSession: () => this.syncMobileAuthSession(this.getRuntimeConfig()),
      onSuccess: this.handleSuccess,
      onResumeFailure: this.handleResumedOAuthFailure,
    });
  private handleResumedOAuthFailure = (cause: unknown): void => {
    if (this.signal.aborted) return;
    const error = toError(cause);
    this.reportError(error, "Resume mobile sign-in");
    const url = new URL(window.location.href);
    url.searchParams.delete("resumeNativeOAuth");
    url.searchParams.set(
      "error_description",
      "Sign-in could not be completed. Please sign in again.",
    );
    window.location.replace(url.href);
  };
  /** Rule W: the native app must get the session of a finished sign-in also when the page has closed. */
  private syncMobileAuthSession(
    runtimeConfig: AuthPageRuntimeConfig,
  ): Effect.Effect<void, unknown> {
    if (runtimeConfig.oauthMode !== "mobile-bridge") return Effect.void;
    const { bgModules, services } = this.deps;
    return Effect.gen(function* () {
      const session = yield* request(() => bgModules.auth.refreshIdToken());
      const payload = JSON.stringify({
        type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
        session,
      });
      yield* request(() =>
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
        services.nativeAuthBridge.postMessage(payload),
      );
    }).pipe(Effect.uninterruptible);
  }
  private openSupportChat = async (anchor: Element): Promise<void> => {
    let failure:
      | {
          error: unknown;
        }
      | undefined;
    await this.executeTask("supportChat", async () => {
      try {
        await this.currentInputs.uiCapabilities.supportChat.openSupportChat({
          getCurrentUser: () => this.deps.bgModules.auth.getCurrentUser(),
          anchor,
        });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic report: a failed support chat is reported also when the page has closed.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Failed to open help chat",
            errorClass: "yellow",
          },
        });
        if (!this.signal.aborted) {
          toastManager.add({
            type: "error",
            title: "Could not open support chat",
          });
        }
        failure = { error };
        throw error;
      }
    });
    if (failure) throw failure.error;
  };
  private handleSuccess = (params?: AuthSuccessPayload): void => {
    this.currentInputs.onSuccess?.(params);
  };
  private reportError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error: toError(error),
      options: { context, errorClass: "yellow" },
    });
  }
}
