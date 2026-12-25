export type OAuthProviderId =
  | "chatgpt"
  | "claude"
  | "grok"
  | "apple"
  | "google"
  | "twitter"
  | "facebook"
  | "github";

export interface AuthUser {
  uid: string;
  isAnonymous: boolean;
  providerId?: OAuthProviderId | null;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  created_at: string | null;
}

export interface AuthSessionPayload {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  tokenType: string | null;
  providerToken: string | null;
  providerRefreshToken: string | null;
}

export interface CompletedOAuthSessionPayload extends AuthSessionPayload {
  providerId: OAuthProviderId | null;
}

export interface AuthSecondFactorChallenge {
  challenge: string;
}

export interface AuthSecondFactorVerification extends AuthSecondFactorChallenge {
  code: string;
  method: "totp" | "backup_code";
}

export interface AuthTwoFactorStatus {
  available: boolean;
  enabled: boolean;
  requiresPassword: boolean;
}

export interface AuthTwoFactorEnrollment {
  totpURI: string;
  backupCodes: string[];
}

export interface OAuthRequestOptions {
  redirectTo?: string;
  skipBrowserRedirect?: boolean;
  scopes?: string;
  queryParams?: Record<string, string>;
  skipGoogleYoutubeAutoImport?: boolean;
}

/** The provider is linked to the account `userId`, and to no other one. */
export type OAuthLinkOptions = OAuthRequestOptions & { userId: string };

type AuthSignupContext = {
  clientTimeZone?: string | null;
};

type AnonymousSignInOptions = {
  userMetadata?: Record<string, string | number | boolean | null>;
};

export interface AuthServiceInterface {
  authStateReady(): Promise<void>;
  getCurrentUser(): Promise<AuthUser | null>;
  onAuthStateChanged(cb: (user: AuthUser | null) => void): () => void;
  authWithEmailAndPassword(
    email: string,
    password: string,
    method: AuthMethod,
    context?: AuthSignupContext,
  ): Promise<AuthUser & { accessToken?: string }>;
  loginWithOAuth(
    providerId: OAuthProviderId,
    payload: AuthSessionPayload,
  ): Promise<AuthUser & { accessToken?: string }>;
  fetchSignInMethodsForEmail(email: string): Promise<string[]>;
  sendPasswordResetEmail(email: string): Promise<void>;
  /** Fails without a change when `userId` is not the signed-in account. */
  updatePassword(password: string, params: { userId: string }): Promise<void>;
  convertAnonymousUserWithEmailAndPassword(
    email: string,
    password: string,
    context?: AuthSignupContext,
  ): Promise<AuthUser & { accessToken?: string }>;
  signOut(): Promise<void>;
  signInWithOAuth(
    providerId: OAuthProviderId,
    options?: OAuthRequestOptions,
  ): Promise<{ url?: string } | void>;
  /** Fails without a request when `userId` is not the signed-in account. */
  linkOAuthIdentity(
    providerId: OAuthProviderId,
    options: OAuthLinkOptions,
  ): Promise<{ url?: string } | void>;
  completeOAuthFromCallbackUrl(
    callbackUrl: string,
  ): Promise<CompletedOAuthSessionPayload>;
  signInAnonymously(options?: AnonymousSignInOptions): Promise<AuthUser>;
  deleteCurrentUser(): Promise<void>;
  refreshIdToken(): Promise<AuthSessionPayload>;
  loginWithCustomToken(
    session: AuthSessionPayload,
  ): Promise<AuthUser & { accessToken?: string }>;
  setPersistence(persistence: "local" | "session" | "memory"): Promise<void>;
}

export type AuthMethod = "login" | "signup";
