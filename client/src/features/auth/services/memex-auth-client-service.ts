import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { isResponseObject } from "@app/common/features/core/utils/response-object";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { AuthSessionStorage } from "../storage/types";
import type {
  MemexAuthSession,
  MemexAuthTokens,
  MemexAuthUser,
} from "../types";
import { accessTokenExpiry } from "../utils/access-token-claims";
import {
  isMissingSession,
  readSession,
  readUser,
  signedInSession,
} from "../utils/memex-auth-response";
import type { MemexAuthClientServiceInterface } from "./types";
import {
  createInstanceAuthRequest,
  InstanceAuthRequestError,
  readSecondFactorChallenge,
} from "../utils/instance-api";
import { getAuthSessionLockName } from "@/features/core/utils/auth-session-lock";
import {
  OAuthTwoFactorRequired,
  parseOAuthCallbackUrl,
} from "@app/common/features/core/utils/instance/oauth-callback";

const REFRESH_MARGIN_MS = 90_000;
const REFRESH_INTERVAL_MS = 30_000;
// Give up waiting for the cross-tab auth lock after 10 s.
const LOCK_ACQUIRE_TIMEOUT_MS = 10_000;
// The return URL of a browser sign-in names the request this browser stored.
const BROWSER_SIGN_IN_PARAM = "memex_sign_in";
// As long as the auth server keeps the sign-in's state.
const BROWSER_SIGN_IN_TTL_MS = 600_000;

/** The stores of a page answer at once, those of the extension later. */
const call = <A>(work: () => A | Promise<A>) =>
  Effect.tryPromise({ try: async () => work(), catch: (error) => error });
const attempt = <A>(work: () => A) =>
  Effect.try({ try: work, catch: (error) => error });

type Listener = Parameters<MemexAuthClientServiceInterface["subscribe"]>[0];
type Deps = {
  request: ReturnType<typeof createInstanceAuthRequest>;
  storageKey: string;
  storage: AuthSessionStorage;
  detectSessionInUrl: boolean;
  lock?: LockManager;
  observeStorage: (listener: () => void) => () => void;
  reportError: (error: unknown, context: string) => void;
};

export class MemexAuthClientService implements MemexAuthClientServiceInterface {
  private readonly listeners = new Set<Listener>();
  private queue: Promise<unknown> = Promise.resolve();
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private stopObservingStorage?: () => void;
  private handledCallback = false;
  private lastRead?: string | null;
  /** Counts the sessions and sign-outs that this client stored. */
  private storedChanges = 0;

  constructor(private readonly deps: Deps) {}

  /** Runs one session operation at a time, also between the browser's tabs. */
  private run<T>(operation: Effect.Effect<T, unknown>): Promise<T> {
    const { lock, request, storageKey } = this.deps;
    const runWhileSelected = () =>
      runBoundaryEffect(
        attempt(() => request.ensureSelected()).pipe(Effect.andThen(operation)),
      );
    const result = this.queue.then(() =>
      lock
        ? lock.request(
            getAuthSessionLockName(storageKey),
            { signal: AbortSignal.timeout(LOCK_ACQUIRE_TIMEOUT_MS) },
            runWhileSelected,
          )
        : runWhileSelected(),
    );
    // A rejected operation reaches its caller and does not hold the queue.
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private notify(session: MemexAuthSession | null): void {
    for (const listener of this.listeners) {
      void Promise.resolve()
        .then(() => listener(session))
        .catch((error) => {
          this.deps.reportError(error, "auth session listener");
        });
    }
  }

  private scheduleRefresh(session: MemexAuthSession | null): void {
    if (!session) {
      clearTimeout(this.refreshTimer);
      return;
    }
    this.scheduleSessionRead(
      Math.max(
        REFRESH_INTERVAL_MS,
        session.expires_at * 1000 - Date.now() - REFRESH_MARGIN_MS + 1,
      ),
    );
  }

  private scheduleSessionRead(delayMs: number): void {
    clearTimeout(this.refreshTimer);
    if (
      !this.listeners.size ||
      (typeof document !== "undefined" && document.hidden)
    ) {
      return;
    }
    this.refreshTimer = setTimeout(() => {
      void this.getSession().catch((error) => {
        this.deps.reportError(error, "scheduled auth session refresh");
        this.scheduleSessionRead(REFRESH_INTERVAL_MS);
      });
    }, delayMs);
  }

  private publish(
    session: MemexAuthSession | null,
  ): Effect.Effect<void, unknown> {
    const { request, storage, storageKey } = this.deps;
    return Effect.gen({ self: this }, function* () {
      yield* attempt(() => request.ensureSelected());
      const serialized = session ? JSON.stringify(session) : null;
      yield* call(() => storage.removeItem(`${storageKey}-code-verifier`));
      if (serialized === null) {
        yield* call(() => storage.removeItem(storageKey));
      } else {
        yield* call(() => storage.setItem(storageKey, serialized));
      }
      this.storedChanges += 1;
      this.lastRead = serialized;
      this.scheduleRefresh(session);
      this.notify(session);
    });
  }

  private readStoredSession(): Effect.Effect<MemexAuthSession | null, unknown> {
    const { storage, storageKey } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const value = yield* call(() => storage.getItem(storageKey));
      const session = yield* attempt(() =>
        value === null ? null : readSession(JSON.parse(value)),
      );
      if (this.lastRead !== undefined && value !== this.lastRead) {
        this.notify(session);
      }
      this.lastRead = value;
      return session;
    });
  }

  private loadSession(): Effect.Effect<MemexAuthSession | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const stored = yield* this.readStoredSession();
      if (!this.handledCallback) {
        this.handledCallback = true;
        const callback = yield* this.readBrowserCallback(stored);
        if (callback) return callback;
      }
      if (
        stored &&
        stored.expires_at * 1000 - Date.now() <= REFRESH_MARGIN_MS
      ) {
        return yield* this.refresh(stored.refresh_token).pipe(
          Effect.catch((error) =>
            isMissingSession(error) ? Effect.succeed(null) : Effect.fail(error),
          ),
        );
      }
      this.scheduleRefresh(stored);
      return stored;
    });
  }

  private get browserSignInKey(): string {
    return `${this.deps.storageKey}-browser-sign-in`;
  }

  /**
   * Stores a sign-in this browser starts and returns its return URL, which
   * names it. Only a callback to that URL can install a session.
   */
  async startBrowserSignIn(returnUrl: string): Promise<string> {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    await this.deps.storage.setItem(
      this.browserSignInKey,
      JSON.stringify({
        id,
        expiresAt: Date.now() + BROWSER_SIGN_IN_TTL_MS,
      }),
    );
    const url = new URL(returnUrl);
    url.searchParams.set(BROWSER_SIGN_IN_PARAM, id);
    return url.href;
  }

  /** Whether a callback names the pending sign-in; each is used once. */
  private takeBrowserSignIn(
    id: string | null,
  ): Effect.Effect<boolean, unknown> {
    const { storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const value = yield* call(() => storage.getItem(this.browserSignInKey));
      const pending: unknown = yield* attempt(() =>
        value === null ? null : JSON.parse(value),
      );
      if (
        !isResponseObject(pending) ||
        typeof pending.id !== "string" ||
        typeof pending.expiresAt !== "number"
      ) {
        return false;
      }
      const expired = pending.expiresAt <= Date.now();
      if (!expired && pending.id !== id) return false;
      yield* call(() => storage.removeItem(this.browserSignInKey));
      return !expired;
    });
  }

  private readBrowserCallback(
    stored: MemexAuthSession | null,
  ): Effect.Effect<MemexAuthSession | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.deps.detectSessionInUrl || typeof window === "undefined") {
        return null;
      }
      const { callbackUrl, callback } = yield* attempt(() => {
        const url = new URL(window.location.href);
        return { callbackUrl: url, callback: parseOAuthCallbackUrl(url.href) };
      });
      const { accessToken, refreshToken } = callback;
      const fragment = new URLSearchParams(callbackUrl.hash.slice(1));
      if (
        !accessToken ||
        !refreshToken ||
        !fragment.get("expires_in") ||
        !fragment.get("token_type")
      ) {
        return null;
      }
      const requestId = callbackUrl.searchParams.get(BROWSER_SIGN_IN_PARAM);
      // The tokens leave the URL whether or not they are accepted.
      callbackUrl.hash = "";
      callbackUrl.searchParams.delete(BROWSER_SIGN_IN_PARAM);
      yield* attempt(() =>
        window.history.replaceState(window.history.state, "", callbackUrl),
      );
      // Any site can link or frame this page with the tokens of an account
      // it controls. Only a top-level page that started the sign-in takes them.
      if (
        window.top !== window.self ||
        !(yield* this.takeBrowserSignIn(requestId))
      ) {
        this.deps.reportError(
          new Error("Ignored a sign-in callback this browser did not start."),
          "auth callback",
        );
        return null;
      }
      if (stored?.access_token === accessToken) return stored;
      return yield* this.restore({
        access_token: accessToken,
        refresh_token: refreshToken,
        provider_token: fragment.get("provider_token"),
        provider_refresh_token: fragment.get("provider_refresh_token"),
      });
    });
  }

  getSession(): Promise<MemexAuthSession | null> {
    return this.run(this.loadSession());
  }

  subscribe(listener: Listener): () => void {
    let notified = false;
    const listenerWithInitial: Listener = (session) => {
      if (!this.listeners.has(listenerWithInitial)) return;
      notified = true;
      return listener(session);
    };
    this.listeners.add(listenerWithInitial);
    if (!this.stopObservingStorage) {
      const read = () => {
        void this.getSession().catch((error) =>
          this.deps.reportError(error, "auth session change"),
        );
      };
      const stopObservingStorage = this.deps.observeStorage(read);
      documentIfAvailable()?.addEventListener("visibilitychange", read);
      this.stopObservingStorage = () => {
        stopObservingStorage();
        documentIfAvailable()?.removeEventListener("visibilitychange", read);
      };
    }

    void this.getSession()
      .catch((error) => {
        this.deps.reportError(error, "initial auth session");
        this.scheduleSessionRead(REFRESH_INTERVAL_MS);
        // The initial event carries no session when the read
        // failed.
        return null;
      })
      .then((session) => {
        if (!notified) return listenerWithInitial(session);
      })
      .catch((error) => this.deps.reportError(error, "auth session listener"));

    return () => {
      this.listeners.delete(listenerWithInitial);
      if (!this.listeners.size) {
        this.stopObservingStorage?.();
        this.stopObservingStorage = undefined;
        clearTimeout(this.refreshTimer);
      }
    };
  }

  private refresh(
    refreshToken: string,
  ): Effect.Effect<MemexAuthSession, unknown> {
    const { request } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const result = yield* call(() =>
        request("token?grant_type=refresh_token", {
          body: { refresh_token: refreshToken },
          legacyClientHeaders: true,
        }),
      );
      const session = yield* attempt(() => readSession(result));
      yield* this.publish(session);
      return session;
    }).pipe(
      Effect.tapError((error) =>
        isMissingSession(error)
          ? this.readStoredSession().pipe(
              Effect.flatMap((stored) =>
                stored?.refresh_token === refreshToken
                  ? this.publish(null)
                  : Effect.void,
              ),
            )
          : Effect.void,
      ),
    );
  }

  refreshSession(): Promise<MemexAuthSession> {
    return this.run(
      Effect.gen({ self: this }, function* () {
        const stored = yield* this.readStoredSession();
        const session = yield* attempt(() => signedInSession(stored));
        return yield* this.refresh(session.refresh_token);
      }),
    );
  }

  async getUser(accessToken: string): Promise<MemexAuthUser> {
    return readUser(
      await this.deps.request("user", {
        accessToken,
        legacyClientHeaders: true,
      }),
    );
  }

  private restore(
    tokens: MemexAuthTokens,
  ): Effect.Effect<MemexAuthSession, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!tokens.access_token || !tokens.refresh_token) {
        return yield* Effect.fail(new Error("Missing auth session tokens."));
      }
      const expiresAt = yield* attempt(() =>
        accessTokenExpiry(tokens.access_token),
      );
      const expiresIn = expiresAt - Date.now() / 1000;
      if (expiresIn <= 0) return yield* this.refresh(tokens.refresh_token);
      const session = {
        ...tokens,
        token_type: "bearer",
        expires_at: expiresAt,
        expires_in: expiresIn,
        user: yield* call(() => this.getUser(tokens.access_token)),
      };
      yield* this.publish(session);
      return session;
    });
  }

  /** Takes the tokens of a sign-in, which end the wait for a callback. */
  private install(
    tokens: MemexAuthTokens,
  ): Effect.Effect<MemexAuthSession, unknown> {
    return this.restore(tokens).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          this.handledCallback = true;
        }),
      ),
    );
  }

  restoreSession(tokens: MemexAuthTokens): Promise<MemexAuthSession> {
    return this.run(this.install(tokens));
  }

  signInWith(
    request: Parameters<MemexAuthClientServiceInterface["signInWith"]>[0],
  ): Promise<MemexAuthSession | null> {
    return this.run(
      Effect.gen({ self: this }, function* () {
        const tokens = yield* request(this.loadSession());
        return tokens ? yield* this.install(tokens) : null;
      }),
    );
  }

  signInWhenSignedOut(
    request: Effect.Effect<MemexAuthTokens | null, unknown>,
  ): Promise<MemexAuthSession | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const changes = this.storedChanges;
        const tokens = yield* request;
        if (!tokens) return null;
        const install = Effect.gen({ self: this }, function* () {
          const stored = yield* this.readStoredSession();
          if (stored || this.storedChanges !== changes) return null;
          return yield* this.install(tokens);
        });
        return yield* call(() => this.run(install));
      }),
    );
  }

  signIn(path: string, body: object, requireSession: boolean) {
    return this.run(
      Effect.gen({ self: this }, function* () {
        const result = yield* call(() =>
          this.deps.request(path, { body, legacyClientHeaders: true }),
        );
        if (
          !requireSession &&
          isResponseObject(result) &&
          !("access_token" in result)
        ) {
          const user = yield* attempt(() => readUser(result));
          return { user, session: null };
        }
        const session = yield* attempt(() => readSession(result));
        yield* this.publish(session);
        return { user: session.user, session };
      }),
    );
  }

  exchangeCodeForSession(code: string): Promise<MemexAuthSession> {
    const { request, storage, storageKey } = this.deps;
    const verifierKey = `${storageKey}-code-verifier`;
    return this.run(
      Effect.gen({ self: this }, function* () {
        const stored = yield* call(() => storage.getItem(verifierKey));
        // A code redeems only with the verifier of a sign-in started here.
        if (stored === null) {
          return yield* Effect.fail(
            new Error("This browser did not start the sign-in."),
          );
        }
        const verifier: unknown = yield* attempt(() => JSON.parse(stored));
        if (typeof verifier !== "string") {
          return yield* Effect.fail(new Error("Invalid OAuth code verifier."));
        }
        const [codeVerifier] = verifier.split("/");
        const redeemed = yield* Effect.exit(
          call(() =>
            request("token?grant_type=pkce", {
              body: { auth_code: code, code_verifier: codeVerifier },
              legacyClientHeaders: true,
              allowSecondFactor: true,
            }),
          ),
        );
        yield* call(() => storage.removeItem(verifierKey));
        const result = yield* redeemed;
        const challenge = readSecondFactorChallenge(result);
        if (challenge) {
          return yield* Effect.fail(
            new OAuthTwoFactorRequired(challenge.challenge),
          );
        }
        const session = yield* attempt(() => readSession(result));
        yield* this.publish(session);
        this.handledCallback = true;
        return session;
      }),
    );
  }

  updateUser(
    attributes: object,
    params?: { userId: string },
  ): Promise<MemexAuthUser> {
    // Runs in the session queue, so no sign-in can come after the account check.
    return this.run(
      Effect.gen({ self: this }, function* () {
        const stored = yield* this.loadSession();
        const session = yield* attempt(() => signedInSession(stored));
        if (params && session.user.id !== params.userId) {
          return yield* Effect.fail(new AccountChangedError());
        }
        const result = yield* call(() =>
          this.deps.request("user", {
            method: "PUT",
            accessToken: session.access_token,
            body: {
              ...attributes,
              code_challenge: null,
              code_challenge_method: null,
            },
            legacyClientHeaders: true,
          }),
        );
        const user = yield* attempt(() => readUser(result));
        yield* this.publish({ ...session, user });
        return user;
      }),
    );
  }

  private endSession(
    session: MemexAuthSession | null,
  ): Effect.Effect<void, unknown> {
    const logOut = session
      ? call(() =>
          this.deps.request("logout?scope=local", {
            method: "POST",
            accessToken: session.access_token,
            legacyClientHeaders: true,
          }),
        ).pipe(
          // A missing or already-revoked server session can be removed locally.
          Effect.catch((error) =>
            error instanceof InstanceAuthRequestError &&
            [401, 403, 404].includes(error.status)
              ? Effect.void
              : Effect.fail(error),
          ),
        )
      : Effect.void;
    return logOut.pipe(Effect.andThen(this.publish(null)));
  }

  signOut(): Promise<void> {
    return this.run(
      this.loadSession().pipe(
        Effect.flatMap((session) => this.endSession(session)),
      ),
    );
  }

  handleRejectedSession(accessToken: string): Promise<void> {
    return this.run(
      Effect.gen({ self: this }, function* () {
        const current = yield* this.readStoredSession();
        if (current?.access_token !== accessToken) return;
        // An eligible pre-cutover guest token is an exchange credential.
        if (current.user.is_anonymous) {
          yield* this.refresh(current.refresh_token);
        } else {
          yield* this.endSession(current);
        }
      }),
    );
  }
}

function documentIfAvailable(): Document | undefined {
  return typeof document === "undefined" ? undefined : document;
}
