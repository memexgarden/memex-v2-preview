import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import {
  formatAuthError,
  isAuthSessionMissing,
} from "@/features/auth/utils/auth-form-errors";
import {
  getPasswordValidationError,
  isPasswordConfirmationError,
} from "@/features/auth/utils/auth-password-validation";
import { readAuthRedirectResult } from "@/features/auth/utils/auth-redirect-result";
import { isRecentlyCreatedAuthUser } from "@/features/auth/utils/recently-created-auth-user";
import {
  peekPairingProvider,
  type SubscriptionLoginProvider,
} from "@/features/auth/utils/subscription-login-provider";
import { copyChatgptCode, runChatgptLogin } from "./chatgpt-login-operations";
import {
  runClaudeLogin,
  submitClaudeAuthorizationCode,
} from "./claude-login-operations";
import { copyGrokCode, runGrokLogin } from "./grok-login-operations";
import { completeExistingSession } from "./existing-session-operations";
import {
  performOAuthSignIn,
  startSubscriptionLoginInFrame,
} from "./oauth-sign-in-operations";
import type {
  AuthPageLogicState,
  AuthPageLogicDependencies,
  SubscriptionLoginRun,
} from "./logic-types";

export type AuthMode = "login" | "signup" | "forgot-password";
export type AuthRecoveryMode = "recovery";
/** A self-hosted instance without an admin account creates that account first. */
export type AuthCreateAdminMode = "create-admin";
export type AuthPageMode = AuthMode | AuthRecoveryMode | AuthCreateAdminMode;
export type AuthOAuthMode = "redirect" | "mobile-bridge";
export type AuthMigrationState = "idle" | "migrating" | "complete" | "error";
export type AuthPreflightStage =
  | "checking-auth"
  | "syncing-extension"
  | "completing-existing-session"
  | "ready";

export interface MobileOAuthBridge {
  requestOAuth(providerId: OAuthProviderId): Promise<AuthSuccessPayload | void>;
}

export interface AuthSuccessPayload {
  isNewUser?: boolean;
  user?: UserDoc | null;
}

export class AuthPageLogic extends Logic<
  {
    services: { logger: LoggerServiceInterface };
    initialInputs: AuthPageLogicDependencies;
  },
  AuthPageLogicState
> {
  private unsubscribeMigration?: () => void;
  private unsubscribeAuthState?: () => void;
  private readonly chatgptRun: SubscriptionLoginRun = { operation: 0 };
  private readonly claudeRun: SubscriptionLoginRun = { operation: 0 };
  private readonly grokRun: SubscriptionLoginRun = { operation: 0 };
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
    await this.executeTask("initialize", () => this.initializeAuth());
  }

  private async initializeAuth(): Promise<void> {
    try {
      if (this.currentInputs.chatgptLogin?.resume()) {
        this.setState({
          initializeState: "success",
          preflightStage: "ready",
        });
        this.resumeLogin("chatgpt");
        return;
      }
      if (this.currentInputs.claudeLogin?.resume()) {
        this.setState({
          initializeState: "success",
          preflightStage: "ready",
        });
        this.resumeLogin("claude");
        return;
      }
      if (this.currentInputs.grokLogin?.resume()) {
        this.setState({
          initializeState: "success",
          preflightStage: "ready",
        });
        this.resumeLogin("grok");
        return;
      }
    } catch (error) {
      this.setState({
        chatgptPairing: null,
        claudePairing: null,
        grokPairing: null,
        error: formatAuthError(error),
      });
      throw new Error(formatAuthError(error));
    }
    const { isRecoveryMode, error: redirectError } = readAuthRedirectResult();

    if (isRecoveryMode) {
      this.setState({ mode: "recovery" });
    }
    if (redirectError && !/auth session missing/i.test(redirectError)) {
      try {
        this.setState({ error: decodeURIComponent(redirectError) });
      } catch (decodingError) {
        this.setState({
          error: formatAuthError(decodingError),
        });
      }
    }

    const instanceAdminSetup = this.currentInputs.instanceAdminSetup;
    if (instanceAdminSetup && !isRecoveryMode) {
      try {
        const needsAdmin = await instanceAdminSetup.needsAdmin();
        if (this.signal.aborted) return;
        if (needsAdmin) {
          this.setState({
            mode: "create-admin",
            isEmailFormOpen: true,
            preflightStage: "ready",
          });
          return;
        }
      } catch (error) {
        this.setState({
          error: formatAuthError(error),
          preflightStage: "ready",
        });
        throw new Error(formatAuthError(error));
      }
    }

    this.unsubscribeMigration =
      this.currentInputs.preflight?.subscribeMigrationState?.(
        (migrationState) => {
          this.setState({ migrationState });
        },
      );
    this.unsubscribeAuthState =
      this.currentInputs.preflight?.subscribeAuthState?.((hasAuthSession) => {
        if (!hasAuthSession || isRecoveryMode) {
          return;
        }

        const getCurrentUser = this.currentInputs.authService.getCurrentUser;
        if (!getCurrentUser) {
          return;
        }

        void getCurrentUser()
          .then((user) => {
            if (!user) {
              return;
            }
            this.setSuccessAndClose({
              isNewUser: isRecentlyCreatedAuthUser(user),
            });
          })
          .catch((error) => {
            if (isAuthSessionMissing(error)) {
              return;
            }
            this.setState({
              error: formatAuthError(error),
            });
          });
      });

    await completeExistingSession({
      isRecoveryMode,
      signal: this.signal,
      getInputs: () => this.currentInputs,
      setState: this.applyPatch,
      setSuccessAndClose: (params) => this.setSuccessAndClose(params),
    });
  }

  protected async onCleanup() {
    this.subscriptionLoginFrame.current?.abort();
    this.chatgptRun.operation++;
    clearTimeout(this.chatgptRun.pollTimer);
    this.claudeRun.operation++;
    clearTimeout(this.claudeRun.pollTimer);
    this.grokRun.operation++;
    clearTimeout(this.grokRun.pollTimer);
    this.unsubscribeMigration?.();
    this.unsubscribeMigration = undefined;
    this.unsubscribeAuthState?.();
    this.unsubscribeAuthState = undefined;
  }

  private resumeLogin(providerId: SubscriptionLoginProvider): void {
    const page = {
      getSignal: () => this.signal,
      setState: this.applyPatch,
    };
    if (providerId === "chatgpt") {
      void runChatgptLogin({
        ...page,
        service: this.currentInputs.chatgptLogin!,
        run: this.chatgptRun,
      });
    } else if (providerId === "claude") {
      void runClaudeLogin({
        ...page,
        service: this.currentInputs.claudeLogin!,
        run: this.claudeRun,
      });
    } else {
      void runGrokLogin({
        ...page,
        service: this.currentInputs.grokLogin!,
        run: this.grokRun,
      });
    }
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
    this.chatgptRun.operation++;
    clearTimeout(this.chatgptRun.pollTimer);
    this.setState({
      chatgptPairing: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    // The card closes first; the server-side cancel is not worth waiting for.
    void this.currentInputs.chatgptLogin?.cancel().catch((error) => {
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

  submitClaudeAuthorizationCode = (): Promise<void> =>
    submitClaudeAuthorizationCode({
      getService: () => this.currentInputs.claudeLogin!,
      run: this.claudeRun,
      getSignal: () => this.signal,
      getState: () => this.state,
      setState: this.applyPatch,
    });

  cancelClaudeLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame.current?.abort();
    this.claudeRun.operation++;
    clearTimeout(this.claudeRun.pollTimer);
    this.setState({
      claudePairing: null,
      claudeAuthorizationCode: "",
      submitCodeState: "pristine",
      submitCodeError: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    // The card closes first; the server-side cancel is not worth waiting for.
    void this.currentInputs.claudeLogin?.cancel().catch((error) => {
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
    this.grokRun.operation++;
    clearTimeout(this.grokRun.pollTimer);
    this.setState({
      grokPairing: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: null,
    });
    // The card closes first; the server-side cancel is not worth waiting for.
    void this.currentInputs.grokLogin?.cancel().catch((error) => {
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
    this.setState({ isEmailFormOpen: true });
  };

  toggleMode = () => {
    if (this.state.isConvertingAnonymousUser) {
      return;
    }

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

    await this.executeTask("resetPassword", async () => {
      this.setState({ error: null });
      try {
        await this.currentInputs.authService.sendPasswordResetEmail(
          this.state.email,
        );
        this.setState({ passwordResetSent: true });
      } catch (error) {
        this.setState({ error: formatAuthError(error) });
        throw new Error(formatAuthError(error));
      }
    });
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

    await this.executeTask("signIn", async () => {
      this.setState({ error: null });
      const { email, password } = this.state;
      try {
        if (mode === "create-admin") {
          await this.currentInputs.instanceAdminSetup!.createAdmin(
            email,
            password,
          );
          // The account exists now: a failed sign-in retries as a plain login.
          this.setState({ mode: "login", passwordConfirm: "" });
        }
        const result =
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the sign-in that the user submitted finishes also when the page closes after createAdmin.
          await this.currentInputs.authService.authWithEmailAndPassword(
            email,
            password,
            mode === "create-admin" ? "login" : mode,
          );

        this.setSuccessAndClose(result ?? undefined);
      } catch (error) {
        this.setState({ error: formatAuthError(error) });
        throw new Error(formatAuthError(error));
      }
    });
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

    await this.executeTask("signIn", async () => {
      this.setState({ error: null });
      try {
        await this.currentInputs.authService.updatePassword(
          this.state.password,
        );
        this.setSuccessAndClose();
      } catch (error) {
        this.setState({ error: formatAuthError(error) });
        throw new Error(formatAuthError(error));
      }
    });
  };

  signInWithOAuth = async (providerId: OAuthProviderId) => {
    if (this.isAuthBusy()) {
      return;
    }

    await this.executeTask("oauth", () =>
      performOAuthSignIn({
        providerId,
        signal: this.signal,
        getInputs: () => this.currentInputs,
        setState: this.applyPatch,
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
      }),
    );
  };

  private setSuccessAndClose(params?: AuthSuccessPayload) {
    if (this.state.success) {
      return;
    }

    const successParams = params ?? {};

    if (this.currentInputs.disableSuccessState) {
      this.setState({ isLoading: false });
      this.currentInputs.onSuccess?.(successParams);
      return;
    }

    this.setState({ success: true, isLoading: false });

    if (this.currentInputs.onSuccess) {
      this.currentInputs.onSuccess(successParams);
    }
    if (successParams.isNewUser) {
      return;
    }
    if (this.currentInputs.oauthMode === "mobile-bridge") {
      return;
    }
    if (typeof window !== "undefined" && window.close) {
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
