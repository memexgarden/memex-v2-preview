import { Effect, Exit } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import {
  getPasswordValidationError,
  isPasswordConfirmationError,
} from "@/features/auth/utils/auth-password-validation";
import { readAuthRedirectResult } from "@/features/auth/utils/auth-redirect-result";
import {
  peekPairingProvider,
  type SubscriptionLoginProvider,
} from "@/features/auth/utils/subscription-login-provider";
import { copyChatgptCode, runChatgptLogin } from "./chatgpt-login-operations";
import {
  runClaudeLogin,
  submitClaudeAuthorizationCode,
} from "./claude-login-operations";
import {
  requestPasswordReset,
  readFormUserId,
  type FormUserId,
  saveNewPassword,
  signInWithEmail,
} from "./email-form-operations";
import { copyGrokCode, runGrokLogin } from "./grok-login-operations";
import { awaitAccountChange } from "@/features/auth/utils/await-account-change";
import {
  completeExistingSessionEffect,
  subscribePreflightAuthState,
} from "./existing-session-operations";
import {
  performOAuthSignIn,
  startSubscriptionLoginInFrame,
} from "./oauth-sign-in-operations";
import type {
  AuthPageLogicState,
  AuthPageLogicDependencies,
  AuthPageMode,
  AuthSuccessPayload,
} from "./logic-types";

/**
 * A window that a person closed and a window that a page of the provider cut
 * off from this page look the same. In both cases the sign-in link can still
 * bring the session, so the message about the closed window waits for it.
 */
const SESSION_LINK_WAIT_MS = 5_000;

export class AuthPageLogic extends Logic<
  {
    services: { logger: LoggerServiceInterface };
    initialInputs: AuthPageLogicDependencies;
  },
  AuthPageLogicState,
  never,
  { loginCancels: KeyedSavesPlugin; confirmation: ConfirmationDialogPlugin }
> {
  /** Each ends on cancel, on a new login of the provider and on cleanup. */
  private readonly loginRuns = {
    chatgpt: new LatestRequest(() => this.signal),
    claude: new LatestRequest(() => this.signal),
    grok: new LatestRequest(() => this.signal),
  };
  /** Ends with the next sign-in, a finished sign-in and on cleanup. */
  private readonly closedWindowWait = new LatestRequest(() => this.signal);
  private claudeLoginSignal: AbortSignal | undefined;
  private recoveryUserId: FormUserId = Exit.succeed(undefined);
  private loginCancelCount = 0;
  private readonly subscriptionLoginFrame: { current: AbortController | null } =
    { current: null };

  private readonly applyPatch = (updates: Partial<AuthPageLogicState>): void =>
    this.setState(updates);

  constructor(deps: {
    services: { logger: LoggerServiceInterface };
    initialInputs: AuthPageLogicDependencies;
  }) {
    super({
      deps,
      plugins: {
        loginCancels: ({ services }) => new KeyedSavesPlugin({ services }),
        confirmation: () => new ConfirmationDialogPlugin({}),
      },
      initialState: {
        mode: "signup",
        email: "",
        password: "",
        passwordConfirm: "",
        pendingOAuthProvider: null,
        error: null,
        isLoading: false,
        initializeState: "pristine",
        initializeError: null,
        signInState: "pristine",
        signInError: null,
        resetPasswordState: "pristine",
        resetPasswordError: null,
        oauthState: "pristine",
        oauthError: null,
        success: false,
        passwordResetSent: false,
        migrationState: "idle",
        preflightStage: "checking-auth",
        isConvertingAnonymousUser: false,
        isLeavingGuest: false,
        isEmailFormOpen: false,
        helpState: "pristine",
        helpError: null,
        copyCodeState: "pristine",
        copyCodeError: null,
        chatgptPairing:
          peekPairingProvider() === "chatgpt" ? { status: "pending" } : null,
        claudePairing:
          peekPairingProvider() === "claude" ? { status: "pending" } : null,
        claudeAuthorizationCode: "",
        submitCodeState: "pristine",
        submitCodeError: null,
        grokPairing:
          peekPairingProvider() === "grok" ? { status: "pending" } : null,
      },
    });
  }

  handleHelpClick = (event: { currentTarget: Element }) => {
    if (!this.currentInputs.onHelpClick) {
      return;
    }
    const anchor = event.currentTarget;

    void this.executeTask("help", async () => {
      try {
        await this.currentInputs.onHelpClick?.(anchor);
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed support chat is logged also when the page has closed.
        this.deps.services.logger.error("Failed to open support chat", {
          error,
        });
        throw error;
      }
    });
  };

  protected async onInitialize() {
    await this.executeTask("initialize", () => this.initializeAuthEffect());
  }

  private initializeAuthEffect(): Effect.Effect<void, Error> {
    const runSignal = this.signal;
    return Effect.gen({ self: this }, function* () {
      try {
        for (const provider of ["chatgpt", "claude", "grok"] as const) {
          if (!this.currentInputs[`${provider}Login`]?.resume()) continue;
          this.setState({
            initializeState: "success",
            preflightStage: "ready",
          });
          this.resumeLogin(provider);
          return;
        }
      } catch (error) {
        const message = formatAuthError(error);
        this.setState({
          chatgptPairing: null,
          claudePairing: null,
          grokPairing: null,
          error: message,
        });
        return yield* Effect.fail(new Error(message));
      }
      const { isRecoveryMode, error: redirectError } = readAuthRedirectResult();

      if (isRecoveryMode) {
        this.setState({ mode: "recovery" });
        const userId = yield* readFormUserId(this.currentInputs.authService);
        if (runSignal.aborted) return;
        this.recoveryUserId = userId;
      }
      if (redirectError) this.setState({ error: redirectError });

      const instanceAdminSetup = this.currentInputs.instanceAdminSetup;
      if (instanceAdminSetup && !isRecoveryMode) {
        const needsAdmin = yield* Effect.tryPromise({
          try: () => instanceAdminSetup.needsAdmin(),
          catch: (error) => {
            const message = formatAuthError(error);
            this.setState({
              error: message,
              preflightStage: "ready",
            });
            return new Error(message);
          },
        });
        if (needsAdmin) {
          this.setState({
            mode: "create-admin",
            isEmailFormOpen: true,
            preflightStage: "ready",
          });
          return;
        }
      }

      if (this.signal.aborted || runSignal.aborted) return;
      const unsubscribeMigration =
        this.currentInputs.preflight?.subscribeMigrationState?.(
          (migrationState) => {
            this.setState({ migrationState });
          },
        );
      if (unsubscribeMigration) {
        this.registerCleanup(unsubscribeMigration);
      }
      const initialRead = new AbortController();
      const options = {
        isRecoveryMode,
        getInputs: () => this.currentInputs,
        setState: this.applyPatch,
        setSuccessAndClose: (params: AuthSuccessPayload) =>
          this.setSuccessAndClose(params),
      };
      const unsubscribeAuthState = subscribePreflightAuthState({
        ...options,
        initialRead,
        signal: runSignal,
        reportError: (error) =>
          this.deps.services.logger.error("Auth session change failed", {
            error,
          }),
      });
      if (unsubscribeAuthState) this.registerCleanup(unsubscribeAuthState);
      this.registerCleanup(() => initialRead.abort());
      if (!initialRead.signal.aborted) {
        yield* Effect.raceFirst(
          completeExistingSessionEffect({
            ...options,
            signal: initialRead.signal,
          }),
          awaitAccountChange(initialRead.signal),
        );
      }
      if (!runSignal.aborted && initialRead.signal.aborted) {
        this.setState({ preflightStage: "ready" });
      }
    });
  }

  protected async onCleanup() {
    this.subscriptionLoginFrame.current?.abort();
  }

  private resumeLogin(providerId: SubscriptionLoginProvider): void {
    const signal = this.loginRuns[providerId].start();
    if (providerId === "claude") this.claudeLoginSignal = signal;
    const { chatgptLogin, claudeLogin, grokLogin } = this.currentInputs;
    const setState = this.applyPatch;
    const logins = {
      chatgpt: () => runChatgptLogin({ service: chatgptLogin!, setState }),
      claude: () => runClaudeLogin({ service: claudeLogin!, setState }),
      grok: () => runGrokLogin({ service: grokLogin!, setState }),
    };
    void runTask({
      name: "subscriptionLogin",
      signal,
      deps: this.deps,
      task: logins[providerId],
    });
  }

  /**
   * The card closes first; the server-side cancel is not worth waiting for.
   * Each cancel has its own key: a second login can be cancelled while the
   * cancel of the first one still runs.
   */
  private cancelLoginOnServer(
    login: { cancel(): Effect.Effect<void, unknown> },
    logFailure: (error: unknown) => void,
  ): void {
    this.loginCancelCount += 1;
    void this.plugins.loginCancels.save(String(this.loginCancelCount), () =>
      login
        .cancel()
        .pipe(Effect.tapError((error) => Effect.sync(() => logFailure(error)))),
    );
  }

  copyChatgptCodeAndOpen = async (): Promise<void> => {
    const pairing = this.state.chatgptPairing;
    if (!pairing?.userCode || !pairing.verificationUrl) return;
    const { userCode, verificationUrl } = pairing;
    await this.executeTask("copyCode", () =>
      copyChatgptCode({
        service: this.currentInputs.chatgptLogin!,
        userCode,
        verificationUrl,
        setState: this.applyPatch,
      }),
    );
  };

  cancelChatgptLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame.current?.abort();
    this.loginRuns.chatgpt.cancel();
    this.setState({
      chatgptPairing: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    const login = this.currentInputs.chatgptLogin;
    if (!login) return;
    this.cancelLoginOnServer(login, (error) => {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed cancel is logged also when the page has closed.
      this.deps.services.logger.error("Chatgpt login cancel failed", {
        error,
      });
    });
  };

  openClaudeLogin = (): void => {
    const url = this.state.claudePairing?.verificationUrl;
    if (!url) return;
    try {
      this.currentInputs.claudeLogin!.open(url);
      this.setState({ error: null });
    } catch (error) {
      this.setState({ error: formatAuthError(error) });
    }
  };

  setClaudeAuthorizationCode = (code: string): void => {
    this.setState({ claudeAuthorizationCode: code });
  };

  submitClaudeAuthorizationCode = async (): Promise<void> => {
    const service = this.currentInputs.claudeLogin;
    const signal = this.claudeLoginSignal;
    const { claudePairing, submitCodeState } = this.state;
    const code = this.state.claudeAuthorizationCode.trim();
    if (!service || !signal || !code || !claudePairing) return;
    if (claudePairing.codeSubmitted || submitCodeState === "success") return;
    await this.executeTask("submitCode", () =>
      submitClaudeAuthorizationCode({
        service,
        code,
        signal,
        getState: () => this.state,
        setState: this.applyPatch,
      }),
    );
  };

  cancelClaudeLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame.current?.abort();
    this.loginRuns.claude.cancel();
    this.setState({
      claudePairing: null,
      claudeAuthorizationCode: "",
      submitCodeState: "pristine",
      submitCodeError: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    const login = this.currentInputs.claudeLogin;
    if (!login) return;
    this.cancelLoginOnServer(login, (error) => {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed cancel is logged also when the page has closed.
      this.deps.services.logger.error("Claude login cancel failed", {
        error,
      });
    });
  };

  copyGrokCodeAndOpen = async (): Promise<void> => {
    const pairing = this.state.grokPairing;
    if (!pairing?.userCode || !pairing.verificationUrl) return;
    const { userCode, verificationUrl } = pairing;
    await this.executeTask("copyCode", () =>
      copyGrokCode({
        service: this.currentInputs.grokLogin!,
        userCode,
        verificationUrl,
        setState: this.applyPatch,
      }),
    );
  };

  cancelGrokLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame.current?.abort();
    this.loginRuns.grok.cancel();
    this.setState({
      grokPairing: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    const login = this.currentInputs.grokLogin;
    if (!login) return;
    this.cancelLoginOnServer(login, (error) => {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed cancel is logged also when the page has closed.
      this.deps.services.logger.error("Grok login cancel failed", {
        error,
      });
    });
  };

  setEmail = (email: string) => {
    this.setState({ email });
  };

  setPassword = (password: string) => {
    this.setState({
      password,
      ...(isPasswordConfirmationError(this.state.error) ? { error: null } : {}),
    });
  };

  setPasswordConfirm = (passwordConfirm: string) => {
    this.setState({
      passwordConfirm,
      ...(isPasswordConfirmationError(this.state.error) ? { error: null } : {}),
    });
  };

  openEmailForm = () => {
    this.closedWindowWait.cancel();
    this.setState({ isEmailFormOpen: true });
  };

  toggleMode = () => {
    if (this.state.isConvertingAnonymousUser) {
      return;
    }

    this.closedWindowWait.cancel();
    this.setState({
      mode: this.state.mode === "signup" ? "login" : "signup",
      passwordConfirm: "",
      pendingOAuthProvider: null,
      error: null,
      passwordResetSent: false,
    });
  };

  setMode = (mode: AuthPageMode) => {
    if (
      this.state.isConvertingAnonymousUser &&
      mode !== "signup" &&
      mode !== "recovery"
    ) {
      return;
    }

    this.closedWindowWait.cancel();
    this.setState({
      mode,
      password: "",
      passwordConfirm: "",
      pendingOAuthProvider: null,
      error: null,
      passwordResetSent: false,
    });
  };

  submitEmailForm = () => {
    if (this.state.mode === "recovery") {
      void this.updatePassword();
    } else if (this.state.mode === "forgot-password") {
      void this.sendPasswordResetEmail();
    } else {
      void this.submitEmailPassword();
    }
  };

  sendPasswordResetEmail = async () => {
    if (this.isAuthBusy() || !this.state.email) {
      return;
    }

    this.closedWindowWait.cancel();
    await this.executeTask("resetPassword", () =>
      requestPasswordReset({
        authService: this.currentInputs.authService,
        email: this.state.email,
        logger: this.deps.services.logger,
        setState: this.applyPatch,
      }),
    );
  };

  submitEmailPassword = async () => {
    const { mode } = this.state;
    if (
      this.isAuthBusy() ||
      mode === "forgot-password" ||
      mode === "recovery"
    ) {
      return;
    }

    const passwordValidationError = getPasswordValidationError(this.state);
    if (passwordValidationError) {
      this.setState({ error: passwordValidationError });
      return;
    }

    this.closedWindowWait.cancel();
    const { email, password } = this.state;
    await this.executeTask("signIn", () =>
      signInWithEmail({
        inputs: this.currentInputs,
        mode,
        email,
        password,
        setState: this.applyPatch,
        onSignedIn: (result) => this.setSuccessAndClose(result),
      }),
    );
  };

  updatePassword = async () => {
    if (this.isAuthBusy() || this.state.mode !== "recovery") {
      return;
    }

    const passwordValidationError = getPasswordValidationError(this.state);
    if (passwordValidationError) {
      this.setState({ error: passwordValidationError });
      return;
    }

    await this.executeTask("signIn", () =>
      saveNewPassword({
        authService: this.currentInputs.authService,
        userId: this.recoveryUserId,
        password: this.state.password,
        logger: this.deps.services.logger,
        setState: this.applyPatch,
        onSaved: () => this.setSuccessAndClose(),
      }),
    );
  };

  signInWithOAuth = async (providerId: OAuthProviderId) => {
    if (this.isAuthBusy()) {
      return;
    }

    this.closedWindowWait.cancel();
    await this.executeTask("oauth", () =>
      performOAuthSignIn({
        providerId,
        signal: this.signal,
        getInputs: () => this.currentInputs,
        setState: this.applyPatch,
        confirmLeavingGuest: this.state.isConvertingAnonymousUser
          ? this.plugins.confirmation.request
          : undefined,
        startLoginInFrame: (subscriptionProviderId, loginUrl) =>
          startSubscriptionLoginInFrame({
            providerId: subscriptionProviderId,
            loginUrl,
            loginFrame: this.subscriptionLoginFrame,
            getSignal: () => this.signal,
            getInputs: () => this.currentInputs,
            setState: this.applyPatch,
            resumeLogin: (loginProviderId) => this.resumeLogin(loginProviderId),
          }),
        setSuccessAndClose: (params) => this.setSuccessAndClose(params),
        onWindowClosed: (message) => this.showClosedWindowLater(message),
      }),
    );
  };

  private showClosedWindowLater(error: string): void {
    // The sign-in link can finish the sign-in before the window closes.
    if (this.state.success) return;
    const signal = this.closedWindowWait.start();
    void runBoundaryEffect(
      Effect.sync(() => {
        if (!signal.aborted && !this.state.success) this.setState({ error });
      }).pipe(Effect.delay(SESSION_LINK_WAIT_MS)),
    );
  }

  private setSuccessAndClose(params?: AuthSuccessPayload) {
    this.closedWindowWait.cancel();
    const isPageClosed = this.signal.aborted;
    if (this.state.success) {
      return;
    }

    const successParams = params ?? {};

    if (this.currentInputs.disableSuccessState) {
      this.setState({ isLoading: false });
      this.currentInputs.onSuccess?.(successParams);
      return;
    }

    this.setState({ success: true, isLoading: false, error: null });

    if (this.currentInputs.onSuccess) {
      this.currentInputs.onSuccess(successParams);
    }
    if (successParams.isNewUser) {
      return;
    }
    if (this.currentInputs.oauthMode === "mobile-bridge") {
      return;
    }
    if (!isPageClosed && typeof window !== "undefined" && window.close) {
      window.close();
    }
  }

  private isAuthBusy(): boolean {
    return (
      this.state.isLoading ||
      this.state.signInState === "running" ||
      this.state.resetPasswordState === "running" ||
      this.state.oauthState === "running"
    );
  }
}
