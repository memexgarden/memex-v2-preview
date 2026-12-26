import type { Effect } from "effect";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  OAuthProviderId,
  AuthMethod,
  AuthUser,
} from "@app/common/features/auth/services/types";
import type {
  ChatgptLoginServiceInterface,
  ChatgptLoginStatus,
  ClaudeLoginServiceInterface,
  ClaudeLoginStatus,
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";

type AuthMode = "login" | "signup" | "forgot-password";
type AuthRecoveryMode = "recovery";
/** A self-hosted instance without an admin account creates that account first. */
type AuthCreateAdminMode = "create-admin";
export type AuthPageMode = AuthMode | AuthRecoveryMode | AuthCreateAdminMode;
export type AuthOAuthMode = "redirect" | "mobile-bridge";
type AuthMigrationState = "idle" | "migrating" | "complete" | "error";
type AuthPreflightStage =
  | "checking-auth"
  | "syncing-extension"
  | "completing-existing-session"
  | "ready";

interface MobileOAuthBridge {
  requestOAuth(providerId: OAuthProviderId): Promise<AuthSuccessPayload | void>;
}

export interface AuthSuccessPayload {
  isNewUser?: boolean;
  user?: UserDoc | null;
}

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
  /** The guest agreed to sign in to another account, without the notes. */
  isLeavingGuest: boolean;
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

interface AuthPreflightHooks {
  hasInstalledExtension?: boolean;
  waitForExtensionSyncIfInstalled?: () => Promise<void>;
  /** Ends the stored session of an account that is gone. */
  checkStoredSession?: () => Promise<unknown>;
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
    updatePassword(password: string, params: { userId: string }): Promise<void>;
    fetchSignInMethodsForEmail(email: string): Promise<string[]>;
    signInWithOAuth(
      providerId: OAuthProviderId,
    ): Promise<AuthSuccessPayload | void>;
    getCurrentUser?(): Promise<AuthUser | null>;
    /** Fails when nobody is signed in, or with the failure of the session read. */
    readSessionUserId(): Effect.Effect<string | undefined, unknown>;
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
  /** A provider signs in to its own account and does not convert a guest. */
  providerLeavesGuest?: boolean;
  mobileOAuthBridge?: MobileOAuthBridge;
  preflight?: AuthPreflightHooks;
  onHelpClick?: (anchor: Element) => void | Promise<void>;
}
