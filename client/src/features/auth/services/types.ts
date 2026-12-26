import type { Effect } from "effect";
import type {
  AuthSecondFactorChallenge,
  AuthSecondFactorVerification,
  AuthServiceInterface,
  AuthSessionPayload,
  AuthTwoFactorEnrollment,
  AuthTwoFactorStatus,
  AuthUser,
  CompletedOAuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import type {
  MemexAuthSession,
  MemexAuthTokens,
  MemexAuthUser,
} from "../types";

/** A field of an instance response that has the wrong type or no value. */
export interface ResponseIssue {
  data: unknown;
  path: (string | number)[];
  expected: "object" | "string" | "boolean" | "array";
  tooSmall?: "array" | "string";
}

export interface AuthenticatedInstanceSession {
  user: AuthUser & { accessToken: string };
  session: CompletedOAuthSessionPayload;
}

export interface AppAuthServiceInterface extends AuthServiceInterface {
  signInWithPasswordOrChallenge(
    email: string,
    password: string,
  ): Promise<
    { user: AuthUser & { accessToken?: string } } | AuthSecondFactorChallenge
  >;
  signInWithSecondFactor(
    verification: AuthSecondFactorVerification,
  ): Promise<AuthenticatedInstanceSession>;
  // Each fails without a change when `userId` is not the signed-in account.
  getTwoFactorStatus(params: { userId: string }): Promise<AuthTwoFactorStatus>;
  enableTwoFactor(params: {
    userId: string;
    password?: string;
  }): Promise<AuthTwoFactorEnrollment>;
  verifyTwoFactorEnrollment(params: {
    userId: string;
    code: string;
  }): Promise<void>;
  disableTwoFactor(params: {
    userId: string;
    password?: string;
  }): Promise<void>;
  resetPasswordWithToken(token: string, password: string): Promise<void>;
  getCurrentSession(params?: {
    userId: string;
  }): Promise<AuthSessionPayload | null>;
  getCurrentUserWithAccessToken(): Promise<
    (AuthUser & { accessToken: string }) | null
  >;
  exchangeOAuthCodeForSession(code: string): Promise<AuthSessionPayload>;
  restoreSession(session: AuthSessionPayload): Promise<AuthSessionPayload>;
  refreshAccessToken(): Promise<string>;
  /** With a session ID, keeps the session of a sign-in that came later. */
  signOut(params?: { sessionId: string }): Promise<void>;
  /** The Memex Auth session of the stored sign-in, or null when signed out. */
  getCurrentSessionId(): Promise<string | null>;
  /** Fails without a change when the session is not the one of the guest. */
  convertAnonymousUserWithEmailAndPassword(
    email: string,
    password: string,
    context: { guestUserId: string; clientTimeZone?: string | null },
  ): Promise<AuthUser & { accessToken?: string }>;
  /** Records the current session as this browser's sign-in link. */
  linkExtensionSession(): Promise<void>;
  /** The session that the callback installed, with its own account. */
  completeOAuthFromCallbackUrl(
    callbackUrl: string,
  ): Promise<CompletedOAuthSessionPayload & { user: AuthUser }>;
  /**
   * Signs in with a new session from this browser's sign-in link. Null without
   * a valid link, and when a sign-in or a sign-out came during the request.
   */
  restoreLinkedExtensionSession(): Promise<AuthenticatedInstanceSession | null>;
  /** Removes this browser's sign-in link. */
  unlinkExtensionSession(): Promise<void>;
}

/** The Memex Auth session of one data client, kept in its session store. */
export interface MemexAuthClientServiceInterface {
  startBrowserSignIn(returnUrl: string): Promise<string>;
  getSession(): Promise<MemexAuthSession | null>;
  subscribe(
    listener: (session: MemexAuthSession | null) => void | Promise<void>,
  ): () => void;
  refreshSession(): Promise<MemexAuthSession>;
  getUser(accessToken: string): Promise<MemexAuthUser>;
  restoreSession(tokens: MemexAuthTokens): Promise<MemexAuthSession>;
  signIn(
    path: string,
    body: object,
    requireSession: boolean,
  ): Promise<{ user: MemexAuthUser; session: MemexAuthSession | null }>;
  /**
   * Installs the session that `request` gets, as one step of the session queue.
   * A sign-in or a sign-out that starts later runs after it. Null when the
   * request gives no tokens. With `canRepeat`, the user can send the sign-in
   * again, so its account read has a time limit.
   */
  signInWith(
    request: (
      loadSession: Effect.Effect<MemexAuthSession | null, unknown>,
    ) => Effect.Effect<MemexAuthTokens | null, unknown>,
    options?: { canRepeat: boolean },
  ): Promise<MemexAuthSession | null>;
  /**
   * Installs the session that `request` gets, unless a session is there or the
   * session changed meanwhile. The queue does not wait for the request.
   */
  signInWhenSignedOut(
    request: Effect.Effect<MemexAuthTokens | null, unknown>,
  ): Promise<MemexAuthSession | null>;
  exchangeCodeForSession(code: string): Promise<MemexAuthSession>;
  /** With a user ID, fails before the request when another account signed in. */
  updateUser(
    attributes: object,
    params?: { userId: string },
  ): Promise<MemexAuthUser>;
  /** With a session ID, keeps the session of a sign-in that came later. */
  signOut(params?: { sessionId: string }): Promise<void>;
  handleRejectedSession(accessToken: string): Promise<void>;
}

export interface SignInLinkServiceInterface {
  /** Consumes a one-time sign-in link token and returns the new session it grants. */
  exchange(token: string): Effect.Effect<AuthSessionPayload, unknown>;
}

export interface McpAppSessionServiceInterface {
  confirmAccount(currentUserId: string | null): Promise<void>;
  notify(
    type: "MEMEX_MCP_APP_AUTHENTICATED" | "MEMEX_MCP_APP_AUTH_ERROR",
  ): void;
}

interface AuthBrowserTab {
  id?: number;
  url?: string;
  pendingUrl?: string;
  windowId: number;
}

export interface AuthBrowserWindow {
  id?: number;
  type?: string;
}

export type AuthBrowserTabMethod =
  "create" | "query" | "get" | "update" | "remove";

export interface AuthExtensionBrowserServiceInterface {
  hasTabs(): boolean;
  hasTabMethod(method: AuthBrowserTabMethod): boolean;
  createTab(params: { url: string; active?: boolean }): Promise<AuthBrowserTab>;
  queryTabs(): Promise<AuthBrowserTab[]>;
  getTab(tabId: number): Promise<AuthBrowserTab>;
  updateTab(
    tabId: number,
    params: { url?: string; active?: boolean },
  ): Promise<unknown>;
  removeTab(tabId: number): Promise<void>;
  hasWindowUpdate(): boolean;
  updateWindow(
    windowId: number,
    params: { focused: boolean; drawAttention?: boolean },
  ): Promise<unknown>;
  hasWindowOpenedEvent(): boolean;
  addWindowOpenedListener(listener: (window: AuthBrowserWindow) => void): void;
  removeWindowOpenedListener(
    listener: (window: AuthBrowserWindow) => void,
  ): void;
  hasCompletedNavigationEvent(): boolean;
  ensureOffscreenRuntime(): Promise<void>;
}

export interface ExtensionSessionLinkNavigationServiceInterface {
  register(
    listener: (details: {
      frameId: number;
      tabId: number;
      url: string;
    }) => void,
  ): boolean;
}

export type SubscriptionOAuthProvider = Extract<
  OAuthProviderId,
  "chatgpt" | "claude" | "grok"
>;

export interface ChatgptLoginStatus {
  status:
    | "pending"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "expired"
    | "cancelled";
  userCode?: string;
  verificationUrl?: string;
  error?: string;
}

export interface ChatgptLoginServiceInterface {
  resume(capturedHash?: string): boolean;
  start(): Effect.Effect<ChatgptLoginStatus, unknown>;
  getStatus(): Effect.Effect<ChatgptLoginStatus, unknown>;
  /** Interruption drops the redirect, not the accepted request. */
  complete(): Effect.Effect<void, unknown>;
  cancel(): Effect.Effect<void, unknown>;
  copyAndOpen(code: string, url: string): Promise<void>;
}

export interface ClaudeLoginStatus {
  status:
    | "pending"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "expired"
    | "cancelled";
  verificationUrl?: string;
  codeSubmitted?: boolean;
  error?: string;
}

export interface ClaudeLoginServiceInterface {
  resume(capturedHash?: string): boolean;
  start(): Effect.Effect<ClaudeLoginStatus, unknown>;
  getStatus(): Effect.Effect<ClaudeLoginStatus, unknown>;
  submitCode(code: string): Effect.Effect<ClaudeLoginStatus, unknown>;
  /** Interruption drops the redirect, not the accepted request. */
  complete(): Effect.Effect<void, unknown>;
  cancel(): Effect.Effect<void, unknown>;
  open(url: string): void;
}

export interface GrokLoginStatus {
  status:
    | "pending"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "expired"
    | "cancelled";
  userCode?: string;
  verificationUrl?: string;
  error?: string;
}

export interface GrokLoginServiceInterface {
  resume(capturedHash?: string): boolean;
  start(): Effect.Effect<GrokLoginStatus, unknown>;
  getStatus(): Effect.Effect<GrokLoginStatus, unknown>;
  /** Interruption drops the redirect, not the accepted request. */
  complete(): Effect.Effect<void, unknown>;
  cancel(): Effect.Effect<void, unknown>;
  copyAndOpen(code: string, url: string): Promise<void>;
}

/**
 * Each call makes the Service for one sign-in page, because the Service keeps
 * the login that this page started.
 */
export interface SubscriptionLoginFactories {
  createChatgptLogin(deps: { origin: string }): ChatgptLoginServiceInterface;
  createClaudeLogin(deps: { origin: string }): ClaudeLoginServiceInterface;
  createGrokLogin(deps: { origin: string }): GrokLoginServiceInterface;
}

export interface AuthPageBuildConfig {
  readonly isWebApp: boolean;
  readonly subscriptionOAuthProviders: readonly SubscriptionOAuthProvider[];
}

export interface NativeAuthBridgeServiceInterface {
  postMessage(message: string): Promise<void>;
}

export type OAuthAuthorizationRequest = {
  client_id: string;
  redirect_uri: string;
  response_type: "code";
  state?: string;
  scope?: string;
  code_challenge: string;
  code_challenge_method: "S256";
  resource?: string;
};

export interface OAuthRelayServiceInterface {
  lookupClient(params: {
    endpoint: string;
    clientId: string;
    redirectUri: string;
    signal?: AbortSignal;
  }): Promise<Response>;
  authorize(params: {
    endpoint: string;
    accessToken: string;
    authorizationRequest: OAuthAuthorizationRequest;
  }): Promise<Response>;
}
