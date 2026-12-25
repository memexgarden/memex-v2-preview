import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { isResponseObject } from "@app/common/features/core/utils/response-object";
import {
  parseInstanceSettings,
  parseSessionTokens,
  parseTwoFactorStatus,
  parseTwoFactorEnrollment,
} from "../utils/instance-response-parser";
import type {
  AuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import type {
  AppAuthServiceInterface,
  AuthenticatedInstanceSession,
} from "./types";
import {
  normalizeOAuthProviderId,
  toAuthSessionPayload,
  toAuthUser,
} from "../utils/memex-auth-payload";
import { accessTokenSessionId } from "../utils/access-token-claims";
import { authForDataClient } from "../utils/data-client-auth";
import {
  EXTENSION_SESSION_LINK_MISSING_CODE,
  EXTENSION_SESSION_LINK_PATH,
  EXTENSION_SESSION_LINK_SESSION_PATH,
} from "@app/common/features/auth/utils/extension-session-link";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import {
  PASSWORD_SIGN_IN_PATH,
  requestPasswordSignIn,
} from "../utils/session-requests";
import { isMissingSession } from "../utils/memex-auth-response";
import { withAuthTimeoutEffect } from "../utils/with-auth-timeout";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { completeOAuthCallback } from "@app/common/features/core/utils/instance/oauth-callback";
import {
  createInstanceAuthRequest,
  InstanceAuthRequestError,
  readSecondFactorChallenge,
  type InstanceAuthDeps,
} from "../utils/instance-api";
import type { MemexAuthSession } from "../types";
import {
  AccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
type Deps = InstanceAuthDeps & { db: CommonDataClient };
const call = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });
const readTokens = (result: unknown) => call(() => parseSessionTokens(result));
/** The account of a session that the instance gave outside a data client. */
const toInstanceSession = (
  installed: MemexAuthSession,
): AuthenticatedInstanceSession => {
  const user = toAuthUser(installed.user)!;
  const session = toAuthSessionPayload(installed);
  return {
    user: { ...user, accessToken: session.accessToken },
    session: { ...session, providerId: user.providerId ?? null },
  };
};
const ANONYMOUS_SIGNUP_EMAIL_DOMAIN = "memex.garden";
const buildAnonymousSignupMetadataEmail = (): string =>
  `anonymous-${generateUUID()}@${ANONYMOUS_SIGNUP_EMAIL_DOMAIN}`;
const providerForRequest = (providerId: OAuthProviderId): string => {
  if (providerId === "chatgpt") return "custom:memex-chatgpt";
  if (providerId === "claude") return "custom:memex-claude";
  if (providerId === "grok") return "custom:memex-grok";
  return providerId === "twitter" ? "x" : providerId;
};

const withSkipGoogleYoutubeAutoImportParam = (
  redirectTo: string,
  shouldSkip: boolean | undefined,
): string => {
  if (!shouldSkip) {
    return redirectTo;
  }
  const url = new URL(redirectTo);
  url.searchParams.set("skipGoogleYoutubeAutoImport", "1");
  return url.toString();
};
export class AuthService implements AppAuthServiceInterface {
  private readonly requestInstanceAuth: ReturnType<
    typeof createInstanceAuthRequest
  >;

  constructor(private readonly deps: Deps) {
    this.requestInstanceAuth = createInstanceAuthRequest(deps);
  }

  private get auth() {
    return authForDataClient(this.deps.db);
  }

  private readSession(
    description: string,
  ): Effect.Effect<MemexAuthSession | null, unknown> {
    return withAuthTimeoutEffect(
      call(() => this.auth.getSession()),
      description,
    );
  }

  authStateReady: AppAuthServiceInterface["authStateReady"] = () =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const session = yield* this.readSession("Auth state bootstrap");
        if (!session) return;
        yield* withAuthTimeoutEffect(
          call((signal) =>
            this.requestInstanceAuth("user", {
              accessToken: session.access_token,
              signal,
            }),
          ),
          "Auth session validation",
        ).pipe(
          Effect.catch((error) =>
            // Only the auth server uses this code. A proxy can also answer 401.
            isMissingSession(error)
              ? call(() =>
                  this.auth.handleRejectedSession(session.access_token),
                )
              : Effect.fail(error),
          ),
        );
      }),
    );

  private readSessionPayload(): Effect.Effect<
    AuthSessionPayload | null,
    unknown
  > {
    return this.readSession("Auth session lookup").pipe(
      Effect.map((session) => (session ? toAuthSessionPayload(session) : null)),
    );
  }

  getCurrentSession: AppAuthServiceInterface["getCurrentSession"] = (params) =>
    runBoundaryEffect(
      this.readSession("Auth session lookup").pipe(
        Effect.map((session) =>
          !session || (params && session.user.id !== params.userId)
            ? null
            : toAuthSessionPayload(session),
        ),
      ),
    );

  getCurrentUser: AppAuthServiceInterface["getCurrentUser"] = () =>
    runBoundaryEffect(
      this.readSession("Auth session lookup").pipe(
        Effect.map((session) => toAuthUser(session?.user ?? null)),
      ),
    );

  getCurrentUserWithAccessToken: AppAuthServiceInterface["getCurrentUserWithAccessToken"] =
    () =>
      runBoundaryEffect(
        this.readSession("Auth session lookup").pipe(
          Effect.map((session) => {
            const user = toAuthUser(session?.user ?? null);
            return session && user
              ? { ...user, accessToken: session.access_token }
              : null;
          }),
        ),
      );

  onAuthStateChanged: AppAuthServiceInterface["onAuthStateChanged"] = (cb) =>
    this.auth.subscribe((session) => cb(toAuthUser(session?.user ?? null)));

  authWithEmailAndPassword: AppAuthServiceInterface["authWithEmailAndPassword"] =
    async (email, password, method, context) => {
      const signup = method === "signup";
      const { user, session } = await this.auth.signIn(
        signup ? "signup" : PASSWORD_SIGN_IN_PATH,
        {
          email,
          password,
          gotrue_meta_security: {},
          ...(signup && {
            data: context?.clientTimeZone
              ? { memex_client_time_zone: context.clientTimeZone }
              : {},
            code_challenge: null,
            code_challenge_method: null,
          }),
        },
        !signup,
      );
      return {
        ...toAuthUser(user)!,
        accessToken: session?.access_token,
      };
    };

  signInWithPasswordOrChallenge: AppAuthServiceInterface["signInWithPasswordOrChallenge"] =
    (email, password) =>
      runBoundaryEffect(
        Effect.gen({ self: this }, function* () {
          let challenge: string | undefined;
          // The request adapter preserves a 401 with a second-factor challenge.
          // The extension returns that challenge across its RPC.
          const request = requestPasswordSignIn(this.requestInstanceAuth, {
            body: { email, password },
            allowSecondFactor: true,
          }).pipe(
            Effect.flatMap((result) => {
              challenge = readSecondFactorChallenge(result)?.challenge;
              return challenge ? Effect.succeed(null) : readTokens(result);
            }),
          );
          const installed = yield* call(() =>
            this.auth.signInWith(() => request, { canRepeat: true }),
          );
          return installed
            ? { user: toInstanceSession(installed).user }
            : { challenge: challenge! };
        }),
      );
  signInWithSecondFactor: AppAuthServiceInterface["signInWithSecondFactor"] = (
    verification,
  ) => {
    const request = call(() =>
      this.requestInstanceAuth("token?grant_type=mfa", { body: verification }),
    ).pipe(Effect.flatMap(readTokens));
    return runBoundaryEffect(
      call(() => this.auth.signInWith(() => request)).pipe(
        Effect.map((installed) => toInstanceSession(installed!)),
      ),
    );
  };
  getTwoFactorStatus: AppAuthServiceInterface["getTwoFactorStatus"] = ({
    userId,
  }) =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const accessToken = yield* readAccountAccessToken(this, userId);
        const instance = yield* call(() =>
          this.requestInstanceAuth("settings"),
        );
        const settings = yield* call(() => parseInstanceSettings(instance));
        if (settings.memex_auth_provider !== "better-auth") {
          return { available: false, enabled: false, requiresPassword: false };
        }
        const status = yield* call(() =>
          this.requestInstanceAuth("mfa/status", { accessToken }),
        );
        return yield* call(() => parseTwoFactorStatus(status));
      }),
    );
  enableTwoFactor: AppAuthServiceInterface["enableTwoFactor"] = ({
    userId,
    password,
  }) =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const accessToken = yield* readAccountAccessToken(this, userId);
        const result = yield* call(() =>
          this.requestInstanceAuth("mfa/enable", {
            body: { password },
            accessToken,
          }),
        );
        return yield* call(() => parseTwoFactorEnrollment(result));
      }),
    );
  /** The change ends the old session, so the answer belongs to its account. */
  private replaceSessionByFactorChange(
    userId: string,
    path: string,
    body: object,
  ) {
    const request = (session: MemexAuthSession | null) =>
      session?.user.id === userId
        ? call(() =>
            this.requestInstanceAuth(`mfa/${path}`, {
              body,
              accessToken: session.access_token,
            }),
          )
        : Effect.fail(new AccountChangedError());
    return runBoundaryEffect(
      call(() =>
        this.auth.signInWith((loadSession) =>
          loadSession.pipe(Effect.flatMap(request), Effect.flatMap(readTokens)),
        ),
      ).pipe(Effect.asVoid),
    );
  }
  verifyTwoFactorEnrollment: AppAuthServiceInterface["verifyTwoFactorEnrollment"] =
    ({ userId, code }) =>
      this.replaceSessionByFactorChange(userId, "verify-enrollment", { code });
  disableTwoFactor: AppAuthServiceInterface["disableTwoFactor"] = ({
    userId,
    password,
  }) => this.replaceSessionByFactorChange(userId, "disable", { password });
  resetPasswordWithToken: AppAuthServiceInterface["resetPasswordWithToken"] =
    async (token, password) => {
      await this.requestInstanceAuth("reset-password", {
        body: { token, password },
      });
    };
  loginWithOAuth: AppAuthServiceInterface["loginWithOAuth"] = async (
    _providerId,
    payload,
  ) => this.loginWithCustomToken(payload);

  fetchSignInMethodsForEmail: AppAuthServiceInterface["fetchSignInMethodsForEmail"] =
    async (_email) => [];
  sendPasswordResetEmail: AppAuthServiceInterface["sendPasswordResetEmail"] =
    async (email) => {
      const { authUrl } = resolveMemexPublicEndpoints(this.deps.getApiUrl());
      const query = new URLSearchParams({
        redirect_to: `${authUrl}?mode=recovery`,
      });
      await this.requestInstanceAuth(`recover?${query}`, {
        body: { email },
      });
    };
  updatePassword: AppAuthServiceInterface["updatePassword"] = (
    password,
    { userId },
  ) =>
    runBoundaryEffect(
      call(() => this.auth.updateUser({ password }, { userId })).pipe(
        Effect.asVoid,
      ),
    );

  convertAnonymousUserWithEmailAndPassword: AppAuthServiceInterface["convertAnonymousUserWithEmailAndPassword"] =
    (email, password, { guestUserId, clientTimeZone }) => {
      const convert = Effect.gen({ self: this }, function* () {
        const user = yield* call(() =>
          this.auth.updateUser(
            {
              email,
              password,
              data: clientTimeZone
                ? { memex_client_time_zone: clientTimeZone }
                : undefined,
            },
            { userId: guestUserId },
          ),
        );
        // Claiming a guest keeps its UUID and reissues its data claims.
        const refreshed = yield* call(() => this.auth.refreshSession());
        if (refreshed.user.id !== user.id) {
          return yield* Effect.fail(
            new Error("Sign in to finish claiming your guest account."),
          );
        }
        return {
          ...toAuthUser(refreshed.user)!,
          accessToken: refreshed.access_token,
        };
      });
      return runBoundaryEffect(convert);
    };

  signOut: AppAuthServiceInterface["signOut"] = (params) =>
    this.auth.signOut(params);

  getCurrentSessionId: AppAuthServiceInterface["getCurrentSessionId"] =
    async () => {
      const session = await this.getCurrentSession();
      return session ? accessTokenSessionId(session.accessToken) : null;
    };

  linkExtensionSession: AppAuthServiceInterface["linkExtensionSession"] = () =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const session = yield* this.readSessionPayload();
        if (!session) {
          return yield* Effect.fail(new Error("Sign in to link this browser."));
        }
        yield* call(() =>
          this.requestInstanceAuth(EXTENSION_SESSION_LINK_PATH, {
            method: "POST",
            accessToken: session.accessToken,
            includeCookies: true,
          }),
        );
      }),
    );

  restoreLinkedExtensionSession: AppAuthServiceInterface["restoreLinkedExtensionSession"] =
    () => {
      const request = call(() =>
        this.requestInstanceAuth(EXTENSION_SESSION_LINK_SESSION_PATH, {
          method: "POST",
          includeCookies: true,
        }),
      ).pipe(
        Effect.flatMap(readTokens),
        Effect.catch((error) =>
          error instanceof InstanceAuthRequestError &&
          error.code === EXTENSION_SESSION_LINK_MISSING_CODE
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
      );
      return runBoundaryEffect(
        call(() => this.auth.signInWhenSignedOut(request)).pipe(
          Effect.map((installed) => installed && toInstanceSession(installed)),
        ),
      );
    };

  unlinkExtensionSession: AppAuthServiceInterface["unlinkExtensionSession"] =
    async () => {
      await this.requestInstanceAuth(EXTENSION_SESSION_LINK_PATH, {
        method: "DELETE",
        includeCookies: true,
      });
    };

  private async authorizePath(
    path: string,
    providerId: OAuthProviderId,
    options: Parameters<AppAuthServiceInterface["signInWithOAuth"]>[1],
    skipRedirect: boolean | undefined,
  ): Promise<string> {
    const redirectTo = await this.auth.startBrowserSignIn(
      withSkipGoogleYoutubeAutoImportParam(
        options?.redirectTo?.trim() ||
          resolveMemexPublicEndpoints(this.deps.getApiUrl()).authUrl,
        options?.skipGoogleYoutubeAutoImport,
      ),
    );
    const query = [
      `provider=${encodeURIComponent(providerForRequest(providerId))}`,
      `redirect_to=${encodeURIComponent(redirectTo)}`,
    ];
    if (options?.scopes)
      query.push(`scopes=${encodeURIComponent(options.scopes)}`);
    if (options?.queryParams)
      query.push(new URLSearchParams(options.queryParams).toString());
    if (skipRedirect) query.push("skip_http_redirect=true");
    return `${path}?${query.join("&")}`;
  }

  signInWithOAuth: AppAuthServiceInterface["signInWithOAuth"] = async (
    providerId,
    options,
  ) => {
    const path = await this.authorizePath(
      "authorize",
      providerId,
      options,
      options?.skipBrowserRedirect,
    );
    const url = this.requestInstanceAuth.url(path);
    if (options?.skipBrowserRedirect) return { url };
    if (typeof window !== "undefined") window.location.assign(url);
  };

  linkOAuthIdentity: AppAuthServiceInterface["linkOAuthIdentity"] = (
    providerId,
    options,
  ) =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const accessToken = yield* readAccountAccessToken(this, options.userId);
        const path = yield* call(() =>
          this.authorizePath(
            "user/identities/authorize",
            providerId,
            options,
            true,
          ),
        );
        const result = yield* call(() =>
          this.requestInstanceAuth(path, {
            accessToken,
            legacyClientHeaders: true,
          }),
        );
        if (!isResponseObject(result) || typeof result.url !== "string") {
          return yield* Effect.fail(
            new Error("The auth server returned no identity linking URL."),
          );
        }
        if (options.skipBrowserRedirect) return { url: result.url };
        if (typeof window !== "undefined") window.location.assign(result.url);
      }),
    );

  completeOAuthFromCallbackUrl: AppAuthServiceInterface["completeOAuthFromCallbackUrl"] =
    async (callbackUrl) => {
      // The session of this callback, also when another sign-in follows it.
      let installed: MemexAuthSession | null = null;
      const session = await completeOAuthCallback({
        callbackUrl,
        adapter: {
          exchangeCodeForSession: async (code) => {
            installed = await this.auth.exchangeCodeForSession(code);
            return { error: null };
          },
          setSession: async (tokens) => {
            installed = await this.auth.restoreSession(tokens);
            return { error: null };
          },
          getSession: async () => ({
            data: { session: installed },
            error: null,
          }),
        },
      });
      return {
        ...toAuthSessionPayload(session),
        providerId: normalizeOAuthProviderId(
          session.user.app_metadata?.provider,
        ),
        user: toAuthUser(session.user)!,
      };
    };
  exchangeOAuthCodeForSession: AppAuthServiceInterface["exchangeOAuthCodeForSession"] =
    async (code) =>
      toAuthSessionPayload(await this.auth.exchangeCodeForSession(code));

  restoreSession: AppAuthServiceInterface["restoreSession"] = async (session) =>
    toAuthSessionPayload(await this.installSession(session));

  signInAnonymously: AppAuthServiceInterface["signInAnonymously"] = async (
    options,
  ) => {
    const { user } = await this.auth.signIn(
      "signup",
      {
        data: {
          ...options?.userMetadata,
          email: buildAnonymousSignupMetadataEmail(),
        },
        gotrue_meta_security: {},
      },
      true,
    );
    return toAuthUser(user)!;
  };

  deleteCurrentUser: AppAuthServiceInterface["deleteCurrentUser"] = () =>
    this.signOut();

  refreshIdToken: AppAuthServiceInterface["refreshIdToken"] = async () => {
    const session = await this.getCurrentSession();
    if (!session) throw new Error("No user logged in");
    return session;
  };

  refreshAccessToken: AppAuthServiceInterface["refreshAccessToken"] =
    async () => (await this.auth.refreshSession()).access_token;

  private installSession(session: AuthSessionPayload) {
    return this.auth.restoreSession({
      access_token: session.accessToken,
      refresh_token: session.refreshToken,
    });
  }

  loginWithCustomToken: AppAuthServiceInterface["loginWithCustomToken"] =
    async (session) => {
      const installed = await this.installSession(session);
      return {
        ...toAuthUser(installed.user)!,
        accessToken: installed.access_token,
      };
    };

  async setPersistence(
    persistence: "local" | "session" | "memory",
  ): Promise<void> {
    // The client uses the storage configured when it was created.
  }
}
