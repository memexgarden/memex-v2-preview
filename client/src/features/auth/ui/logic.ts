import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { captureLoginHashInFrame } from "@/features/auth/utils/capture-login-hash-in-frame";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { ChatgptLoginStatus } from "@/features/auth/services/chatgpt-login-types";
import type { ClaudeLoginStatus } from "@/features/auth/services/claude-login-types";
import type { GrokLoginStatus } from "@/features/auth/services/grok-login-types";
import {
  formatAuthError,
  isAuthSessionMissing,
  type AuthError,
} from "@/features/auth/utils/auth-form-errors";
import {
  getPasswordValidationError,
  isPasswordConfirmationError,
} from "@/features/auth/utils/auth-password-validation";
import { isRecentlyCreatedAuthUser } from "@/features/auth/utils/recently-created-auth-user";
import {
  peekPairingProvider,
  type SubscriptionLoginProvider,
} from "@/features/auth/utils/subscription-login-provider";
import type {
  AuthPageLogicState,
  AuthPageLogicDependencies,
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
  private chatgptPollTimer?: ReturnType<typeof setTimeout>;
  private chatgptOperation = 0;
  private claudePollTimer?: ReturnType<typeof setTimeout>;
  private claudeOperation = 0;
  private grokPollTimer?: ReturnType<typeof setTimeout>;
  private grokOperation = 0;
  private subscriptionLoginFrame: AbortController | null = null;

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
        void this.resumeChatgptLogin();
        return;
      }
      if (this.currentInputs.claudeLogin?.resume()) {
        this.setState({
          initializeState: "success",
          preflightStage: "ready",
        });
        void this.resumeClaudeLogin();
        return;
      }
      if (this.currentInputs.grokLogin?.resume()) {
        this.setState({
          initializeState: "success",
          preflightStage: "ready",
        });
        void this.resumeGrokLogin();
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
    let isRecoveryMode = false;

    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(window.location.hash.substring(1));
      isRecoveryMode = urlParams.get("mode") === "recovery";
      const error =
        urlParams.get("error_description") ||
        urlParams.get("error") ||
        hashParams.get("error_description") ||
        hashParams.get("error");

      if (isRecoveryMode) {
        this.setState({ mode: "recovery" });
      }
      if (error && !/auth session missing/i.test(error)) {
        try {
          this.setState({ error: decodeURIComponent(error) });
        } catch (decodingError) {
          this.setState({
            error: formatAuthError(decodingError),
          });
        }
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

    try {
      if (!this.currentInputs.authService.getCurrentUser) {
        return;
      }

      const hasInstalledExtension =
        this.currentInputs.preflight?.hasInstalledExtension === true;
      let didExtensionSyncComplete = false;
      const extensionSyncPromise =
        hasInstalledExtension &&
        this.currentInputs.preflight?.waitForExtensionSyncIfInstalled
          ? this.currentInputs.preflight
              .waitForExtensionSyncIfInstalled()
              .finally(() => {
                didExtensionSyncComplete = true;
              })
          : null;

      const signal = this.signal;
      let user = await this.currentInputs.authService.getCurrentUser();

      if (extensionSyncPromise) {
        if (!didExtensionSyncComplete) {
          this.setState({ preflightStage: "syncing-extension" });
        }

        await extensionSyncPromise;

        if (!user) {
          if (signal.aborted) return;
          user = await this.currentInputs.authService.getCurrentUser();
        }
      }

      if (user?.isAnonymous && !isRecoveryMode) {
        this.setState({
          mode: "signup",
          isConvertingAnonymousUser: true,
        });
        return;
      }

      if (user && !isRecoveryMode) {
        this.setState({ preflightStage: "completing-existing-session" });
        this.setSuccessAndClose({
          isNewUser: isRecentlyCreatedAuthUser(user),
        });
      }
    } catch (e) {
      if (!isAuthSessionMissing(e)) {
        this.setState({ error: formatAuthError(e) });
        throw new Error(formatAuthError(e));
      }
    } finally {
      this.setState({ preflightStage: "ready" });
    }
  }

  protected async onCleanup() {
    this.subscriptionLoginFrame?.abort();
    this.chatgptOperation++;
    clearTimeout(this.chatgptPollTimer);
    this.claudeOperation++;
    clearTimeout(this.claudePollTimer);
    this.grokOperation++;
    clearTimeout(this.grokPollTimer);
    this.unsubscribeMigration?.();
    this.unsubscribeMigration = undefined;
    this.unsubscribeAuthState?.();
    this.unsubscribeAuthState = undefined;
  }

  private async resumeChatgptLogin(): Promise<void> {
    const service = this.currentInputs.chatgptLogin!;
    const operation = ++this.chatgptOperation;
    this.setState({
      chatgptPairing: { status: "pending" },
      isLoading: true,
      pendingOAuthProvider: "chatgpt",
      error: null,
    });
    const update = async (status: ChatgptLoginStatus): Promise<void> => {
      if (operation !== this.chatgptOperation) return;
      this.setState({ chatgptPairing: status });
      if (status.status === "completed") {
        await service.complete();
      } else if (["failed", "expired", "cancelled"].includes(status.status)) {
        this.setState({
          isLoading: false,
          error:
            status.error || "ChatGPT sign-in ended. Go back and try again.",
        });
      } else {
        this.chatgptPollTimer = setTimeout(() => {
          if (this.signal.aborted) return;
          void service.getStatus().then(update).catch(failed);
        }, 2000);
      }
    };
    const failed = (error: unknown) => {
      if (this.signal.aborted || operation !== this.chatgptOperation) return;
      this.setState({
        chatgptPairing: { status: "failed" },
        isLoading: false,
        error: formatAuthError(error),
      });
    };
    try {
      await update(await service.start());
    } catch (error) {
      failed(error);
    }
  }

  copyChatgptCodeAndOpen = async (): Promise<void> => {
    const pairing = this.state.chatgptPairing;
    if (!pairing?.userCode || !pairing.verificationUrl) return;
    const { userCode, verificationUrl } = pairing;
    await this.executeTask("copyCode", async () => {
      try {
        await this.currentInputs.chatgptLogin!.copyAndOpen(
          userCode,
          verificationUrl,
        );
        this.setState({ error: null });
      } catch {
        const message =
          "The code could not be copied automatically. Select and copy the code above before continuing.";
        this.setState({ error: message });
        throw new Error(message);
      }
    });
  };

  cancelChatgptLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame?.abort();
    this.chatgptOperation++;
    clearTimeout(this.chatgptPollTimer);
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

  private async resumeClaudeLogin(): Promise<void> {
    const service = this.currentInputs.claudeLogin!;
    const operation = ++this.claudeOperation;
    this.setState({
      claudePairing: { status: "pending" },
      claudeAuthorizationCode: "",
      submitCodeState: "pristine",
      submitCodeError: null,
      isLoading: true,
      pendingOAuthProvider: "claude",
      error: null,
    });
    const update = async (status: ClaudeLoginStatus): Promise<void> => {
      if (operation !== this.claudeOperation) return;
      this.setState({ claudePairing: status });
      if (status.status === "completed") {
        await service.complete();
      } else if (["failed", "expired", "cancelled"].includes(status.status)) {
        this.setState({
          isLoading: false,
          error: status.error || "Claude sign-in ended. Go back and try again.",
        });
      } else {
        this.claudePollTimer = setTimeout(() => {
          if (this.signal.aborted) return;
          void service.getStatus().then(update).catch(failed);
        }, 2000);
      }
    };
    const failed = (error: unknown) => {
      if (this.signal.aborted || operation !== this.claudeOperation) return;
      this.setState({
        claudePairing: { status: "failed" },
        isLoading: false,
        error: formatAuthError(error),
      });
    };
    try {
      await update(await service.start());
    } catch (error) {
      failed(error);
    }
  }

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
    const code = this.state.claudeAuthorizationCode.trim();
    const pairing = this.state.claudePairing;
    if (
      !code ||
      !pairing ||
      pairing.codeSubmitted ||
      this.state.submitCodeState === "running" ||
      this.state.submitCodeState === "success"
    ) {
      return;
    }
    const operation = this.claudeOperation;
    this.setState({
      submitCodeState: "running",
      submitCodeError: null,
      error: null,
    });
    try {
      await this.currentInputs.claudeLogin!.submitCode(code);
      const currentPairing = this.state.claudePairing;
      if (
        this.signal.aborted ||
        operation !== this.claudeOperation ||
        !currentPairing
      )
        return;
      this.setState({
        claudeAuthorizationCode: "",
        submitCodeState: "success",
        claudePairing: { ...currentPairing, codeSubmitted: true },
        error: null,
      });
    } catch (error) {
      if (this.signal.aborted || operation !== this.claudeOperation) return;
      this.setState({
        submitCodeState: "error",
        submitCodeError: formatAuthError(error),
        error: formatAuthError(error),
      });
    }
  };

  cancelClaudeLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame?.abort();
    this.claudeOperation++;
    clearTimeout(this.claudePollTimer);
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

  private async resumeGrokLogin(): Promise<void> {
    const service = this.currentInputs.grokLogin!;
    const operation = ++this.grokOperation;
    this.setState({
      grokPairing: { status: "pending" },
      isLoading: true,
      pendingOAuthProvider: "grok",
      error: null,
    });
    const update = async (status: GrokLoginStatus): Promise<void> => {
      if (operation !== this.grokOperation) return;
      this.setState({ grokPairing: status });
      if (status.status === "completed") {
        await service.complete();
      } else if (["failed", "expired", "cancelled"].includes(status.status)) {
        this.setState({
          isLoading: false,
          error: status.error || "Grok sign-in ended. Go back and try again.",
        });
      } else {
        this.grokPollTimer = setTimeout(() => {
          if (this.signal.aborted) return;
          void service.getStatus().then(update).catch(failed);
        }, 2000);
      }
    };
    const failed = (error: unknown) => {
      if (this.signal.aborted || operation !== this.grokOperation) return;
      this.setState({
        grokPairing: { status: "failed" },
        isLoading: false,
        error: formatAuthError(error),
      });
    };
    try {
      await update(await service.start());
    } catch (error) {
      failed(error);
    }
  }

  copyGrokCodeAndOpen = async (): Promise<void> => {
    const pairing = this.state.grokPairing;
    if (!pairing?.userCode || !pairing.verificationUrl) return;
    const { userCode, verificationUrl } = pairing;
    await this.executeTask("copyCode", async () => {
      try {
        await this.currentInputs.grokLogin!.copyAndOpen(
          userCode,
          verificationUrl,
        );
        this.setState({ error: null });
      } catch {
        const message =
          "The code could not be copied automatically. Select and copy the code above before continuing.";
        this.setState({ error: message });
        throw new Error(message);
      }
    });
  };

  cancelGrokLogin = async (): Promise<void> => {
    this.subscriptionLoginFrame?.abort();
    this.grokOperation++;
    clearTimeout(this.grokPollTimer);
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

    await this.executeTask("oauth", () => this.performOAuthSignIn(providerId));
  };

  private getSubscriptionLoginService(providerId: SubscriptionLoginProvider) {
    return providerId === "chatgpt"
      ? this.currentInputs.chatgptLogin
      : providerId === "claude"
        ? this.currentInputs.claudeLogin
        : this.currentInputs.grokLogin;
  }

  private setSubscriptionPairingPending(
    providerId: SubscriptionLoginProvider,
    isPending: boolean,
  ) {
    const pairing = isPending ? { status: "pending" as const } : null;
    if (providerId === "chatgpt") this.setState({ chatgptPairing: pairing });
    else if (providerId === "claude") this.setState({ claudePairing: pairing });
    else this.setState({ grokPairing: pairing });
  }

  /**
   * Shows the provider's pairing card at once and runs the authorize
   * redirects in a hidden frame, so the page never reloads between the
   * click and the sign-in code.
   */
  private async startSubscriptionLoginInFrame(
    providerId: SubscriptionLoginProvider,
    loginUrl: string,
  ): Promise<void> {
    this.subscriptionLoginFrame?.abort();
    const frame = new AbortController();
    this.subscriptionLoginFrame = frame;
    this.setSubscriptionPairingPending(providerId, true);
    this.setState({
      isLoading: true,
      pendingOAuthProvider: providerId,
      error: null,
    });
    try {
      const hash = await captureLoginHashInFrame({
        url: loginUrl,
        hashKey: `${providerId}_login`,
        signal: frame.signal,
      });
      if (this.signal.aborted || frame.signal.aborted) return;
      this.getSubscriptionLoginService(providerId)!.resume(hash);
    } catch (error) {
      if (this.signal.aborted || frame.signal.aborted) return;
      this.setSubscriptionPairingPending(providerId, false);
      this.setState({
        isLoading: false,
        pendingOAuthProvider: null,
        error: formatAuthError(error),
      });
      throw error;
    } finally {
      if (this.subscriptionLoginFrame === frame) {
        this.subscriptionLoginFrame = null;
      }
    }
    if (providerId === "chatgpt") void this.resumeChatgptLogin();
    else if (providerId === "claude") void this.resumeClaudeLogin();
    else void this.resumeGrokLogin();
  }

  private async performOAuthSignIn(providerId: OAuthProviderId): Promise<void> {
    let shouldKeepPendingOAuthState = false;
    const signal = this.signal;

    this.setState({
      pendingOAuthProvider: providerId,
      error: null,
    });
    try {
      if (
        providerId === "chatgpt" ||
        providerId === "claude" ||
        providerId === "grok"
      ) {
        const loginUrl = this.getSubscriptionLoginService(providerId)
          ? await this.currentInputs.authService.getSubscriptionLoginUrl?.(
              providerId,
            )
          : null;
        if (loginUrl) {
          // The pairing card owns the loading state from here on.
          shouldKeepPendingOAuthState = true;
          await this.startSubscriptionLoginInFrame(providerId, loginUrl);
          return;
        }
      }
      if (
        this.currentInputs.oauthMode === "mobile-bridge" &&
        (providerId === "apple" ||
          providerId === "google" ||
          providerId === "twitter")
      ) {
        if (!this.currentInputs.mobileOAuthBridge) {
          throw new Error("Missing mobile OAuth bridge");
        }
        if (signal.aborted) return;
        const result =
          await this.currentInputs.mobileOAuthBridge.requestOAuth(providerId);
        this.setSuccessAndClose(result ?? undefined);
        return;
      }

      if (signal.aborted) return;
      const result =
        await this.currentInputs.authService.signInWithOAuth(providerId);
      if (!result) {
        // Keep the clicked button pending until the browser leaves the page.
        shouldKeepPendingOAuthState = true;
        this.setState({ isLoading: true });
        return;
      }
      this.setSuccessAndClose(result);
    } catch (error) {
      const authError = error as AuthError;
      if (authError.code === "auth/account-exists-with-different-credential") {
        try {
          await this.handleAccountLinking(authError);
        } catch (linkingError) {
          this.setState({
            error: formatAuthError(linkingError),
            isLoading: false,
          });
          throw new Error(formatAuthError(linkingError));
        }
      } else {
        this.setState({
          error: formatAuthError(error),
          isLoading: false,
        });
        throw new Error(formatAuthError(error));
      }
    } finally {
      if (!shouldKeepPendingOAuthState) {
        this.setState({
          isLoading: false,
          pendingOAuthProvider: null,
        });
      }
    }
  }

  private setSuccessAndClose(params?: AuthSuccessPayload) {
    if (this.state.success) {
      return;
    }

    const successParams = params ?? {};

    if (this.currentInputs.disableSuccessState) {
      this.setState({ isLoading: false });

      if (this.currentInputs.onSuccess) {
        this.currentInputs.onSuccess(successParams);
      }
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

  private async handleAccountLinking(error: AuthError) {
    const errorWithCustomData = error as { customData?: { email?: string } };
    const email = errorWithCustomData.customData?.email;

    if (!email) {
      throw new Error(
        "This account is already registered with a different sign-in method. Please use the original sign-in method.",
      );
    }

    const signInMethods =
      await this.currentInputs.authService.fetchSignInMethodsForEmail(email);

    if (signInMethods.length === 0) {
      throw new Error(
        "Unable to determine existing sign-in methods for this account.",
      );
    }

    const methodNames = signInMethods
      .map((method) => {
        if (method === "apple.com") return "Apple";
        if (method === "google.com") return "Google";
        if (method === "twitter.com") return "Twitter";
        if (method === "facebook.com") return "Facebook";
        if (method === "github.com") return "GitHub";
        if (method === "password") return "Email/Password";
        return method;
      })
      .join(", ");

    throw new Error(
      `An account with this email already exists using: ${methodNames}. Please sign in with that method first, then you can link additional sign-in methods in your account settings.`,
    );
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
