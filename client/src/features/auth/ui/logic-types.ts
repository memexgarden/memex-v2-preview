import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  OAuthProviderId,
  AuthMethod,
  AuthUser,
} from "@app/common/features/auth/services/types";
import type {
  ChatgptLoginServiceInterface,
  ChatgptLoginStatus,
} from "@/features/auth/services/chatgpt-login-types";
import type {
  ClaudeLoginServiceInterface,
  ClaudeLoginStatus,
} from "@/features/auth/services/claude-login-types";
import type {
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/grok-login-types";
import type {
  AuthPageMode,
  AuthOAuthMode,
  AuthMigrationState,
  AuthPreflightStage,
  MobileOAuthBridge,
  AuthSuccessPayload,
} from "./logic";

export interface AuthPageLogicState {
  mode: AuthPageMode;
  email: string;
  password: string;
  passwordConfirm: string;
  pendingOAuthProvider: OAuthProviderId | null;
  error: string | null;
  isLoading: boolean;
  initializeState: TaskState;
  initializeError: string | null;
  signInState: TaskState;
  signInError: string | null;
  resetPasswordState: TaskState;
  resetPasswordError: string | null;
  oauthState: TaskState;
  oauthError: string | null;
  success: boolean;
  passwordResetSent: boolean;
  migrationState: AuthMigrationState;
  preflightStage: AuthPreflightStage;
  isConvertingAnonymousUser: boolean;
  isEmailFormOpen: boolean;
  helpState: TaskState;
  helpError: string | null;
  copyCodeState: TaskState;
  copyCodeError: string | null;
  chatgptPairing: ChatgptLoginStatus | null;
  claudePairing: ClaudeLoginStatus | null;
  claudeAuthorizationCode: string;
  submitCodeState: TaskState;
  submitCodeError: string | null;
  grokPairing: GrokLoginStatus | null;
}

/** The login run of one provider. A new operation number ends the run before it. */
export interface SubscriptionLoginRun {
  operation: number;
  pollTimer?: ReturnType<typeof setTimeout>;
}

export interface AuthPreflightHooks {
  hasInstalledExtension?: boolean;
  waitForExtensionSyncIfInstalled?: () => Promise<void>;
  subscribeMigrationState?: (
    cb: (state: AuthMigrationState) => void,
  ) => () => void;
  subscribeAuthState?: (cb: (hasAuthSession: boolean) => void) => () => void;
}

export interface AuthPageLogicDependencies {
  chatgptLogin?: ChatgptLoginServiceInterface;
  claudeLogin?: ClaudeLoginServiceInterface;
  grokLogin?: GrokLoginServiceInterface;
  authService: {
    authWithEmailAndPassword(
      email: string,
      password: string,
      method: AuthMethod,
    ): Promise<AuthSuccessPayload | void>;
    sendPasswordResetEmail(email: string): Promise<void>;
    updatePassword(password: string): Promise<void>;
    fetchSignInMethodsForEmail(email: string): Promise<string[]>;
    signInWithOAuth(
      providerId: OAuthProviderId,
    ): Promise<AuthSuccessPayload | void>;
    getCurrentUser?(): Promise<AuthUser | null>;
    /** Authorize URL for a ChatGPT, Claude or Grok login, run in a frame; null when another flow handles it. */
    getSubscriptionLoginUrl?(
      providerId: OAuthProviderId,
    ): Promise<string | null>;
  };
  /** On a self-hosted instance: creates the first admin account while the instance has none. */
  instanceAdminSetup?: {
    needsAdmin(): Promise<boolean>;
    createAdmin(email: string, password: string): Promise<void>;
  };
  onSuccess?: (params?: AuthSuccessPayload) => void;
  closeDelayMs?: number;
  disableSuccessState?: boolean;
  oauthMode?: AuthOAuthMode;
  mobileOAuthBridge?: MobileOAuthBridge;
  preflight?: AuthPreflightHooks;
  onHelpClick?: (anchor: Element) => void | Promise<void>;
}
