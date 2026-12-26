import type {
  AuthSessionPayload,
  AuthUser,
} from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import { AuthBackgroundLogic } from "../logic/auth-background-logic";
import type {
  AuthBackgroundEvent,
  Deps,
  OffscreenAuthResponseMessage,
} from "../logic/types";
import type {
  AuthBrowserTabMethod,
  AuthBrowserWindow,
} from "../services/types";
import { AuthExtensionSessionLinkStorage } from "../storage/auth-extension-session-link-storage";
import { AuthStorage } from "../storage/auth-storage";
import { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";

export type TestAuthUser = AuthUser & { accessToken?: string };
type WithoutRequestId<Message> = Message extends { requestId: string }
  ? Omit<Message, "requestId"> & { requestId?: string }
  : never;
type OAuthResult = WithoutRequestId<OffscreenAuthResponseMessage>;
type TestTab = {
  id?: number;
  url?: string;
  pendingUrl?: string;
  windowId: number;
};

export const session = (
  over: Partial<AuthSessionPayload> = {},
): AuthSessionPayload => ({
  accessToken: "access",
  refreshToken: "refresh",
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
  ...over,
});

export const authUser = (
  uid: string,
  over: Partial<TestAuthUser> = {},
): TestAuthUser => ({
  uid,
  isAnonymous: false,
  email: `${uid}@example.com`,
  displayName: null,
  photoURL: null,
  created_at: "2020-01-01T00:00:00.000Z",
  ...over,
});

/** An account that the Logic takes for a sign-up of the last minute. */
export const newAuthUser = (uid: string, over: Partial<TestAuthUser> = {}) =>
  authUser(uid, { created_at: new Date().toISOString(), ...over });

export const userDoc = (id: string, over: Partial<UserDoc> = {}): UserDoc => ({
  id,
  created_at: 1,
  updated_at: 10,
  email: `${id}@example.com`,
  name: id,
  picture: null,
  featurebaseJwtToken: "",
  featurebaseSignedUp: false,
  betaChannel: false,
  isAdmin: false,
  ...over,
});

class MemoryWebStorage {
  readonly values = new Map<string, string>();
  getItem = (key: string) => this.values.get(key) ?? null;
  setItem = (key: string, value: string) => void this.values.set(key, value);
  removeItem = (key: string) => void this.values.delete(key);
}

/** A set of handlers that, as in a browser, removes only the exact handler. */
class Listeners<Args extends unknown[]> {
  readonly handlers = new Set<(...args: Args) => unknown>();
  add = (handler: (...args: Args) => unknown) => {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  };
  send = (...args: Args) =>
    [...this.handlers].map((handler) => handler(...args));
}

export type AuthBackgroundTestOptions = {
  signedInAs?: TestAuthUser | null;
  users?: UserDoc[];
  cachedUser?: unknown;
  isWebApp?: boolean;
  isObsidian?: boolean;
  /** The sign-in link of web app and extension is off by default. */
  sessionLink?: boolean;
  linkedSessionId?: string;
  /** The storage and the locks that the tabs of one browser share. */
  sharedBrowser?: { storage: Map<string, unknown>; locks: LockManager };
  hasSessionStorage?: boolean;
  tabs?: TestTab[];
  getActiveBackendProfile?: Deps["getActiveBackendProfile"];
  tabMethods?: AuthBrowserTabMethod[];
  /** The user storage of a test database. Without it, a Map has `users`. */
  userStorage?: Deps["storage"]["user"];
};

/**
 * The real AuthBackgroundLogic and its real storage classes on in-memory
 * browser storage. Only the outside services are fakes. `trace` has every
 * service call, cache write, tab change and event, in the order it happened.
 */
export function createAuthBackground(options: AuthBackgroundTestOptions = {}) {
  const trace: string[] = [];
  const failures = new Map<string, unknown>();
  const holds = new Map<string, Promise<void>>();
  /** Records the call, then waits for or fails with what the test set. */
  const call = async (name: string, detail = ""): Promise<void> => {
    trace.push(detail ? `${name} ${detail}` : name);
    await holds.get(name);
    if (failures.has(name)) throw failures.get(name);
  };

  const users = new Map((options.users ?? []).map((user) => [user.id, user]));
  const server = {
    users,
    authUser: options.signedInAs ?? null,
    signInAs: null as TestAuthUser | null,
    session: session(),
    sessionId: "session-1" as string | null,
    /** The auth server no longer knows the session. */
    isSessionGone: false,
    completedProviderId: null as string | null,
    /** How many profile reads miss the row of a user that is still new. */
    missingProfileReads: 0,
    linkedSession: null as { user: TestAuthUser } | null,
    challenge: null as string | null,
    functionResults: {} as Record<string, unknown>,
  };
  const authListeners = new Listeners<[AuthUser | null]>();
  const runtimeMessages = new Listeners<[OffscreenAuthResponseMessage]>();
  /** The offscreen page knows the request that it got last. */
  const offscreen = { requestId: "" };
  const windowsOpened = new Listeners<[AuthBrowserWindow]>();

  const signIn = async (name: string, detail?: string) => {
    await call(name, detail);
    server.authUser = server.signInAs ?? server.authUser;
    return server.authUser!;
  };
  const readUser = (userId: string) => {
    if (server.missingProfileReads > 0) {
      server.missingProfileReads -= 1;
      return null;
    }
    return users.get(userId) ?? null;
  };
  const completedSession = () => ({
    ...server.session,
    providerId: server.completedProviderId,
  });

  const auth = {
    getCurrentUser: async () => {
      if (failures.has("auth.getCurrentUser")) {
        throw failures.get("auth.getCurrentUser");
      }
      return server.authUser;
    },
    onAuthStateChanged: authListeners.add,
    authStateReady: async () => {
      const checked = server.authUser;
      await call("auth.authStateReady");
      // As the service, it ends only the session that it asked about.
      if (server.isSessionGone && server.authUser === checked) {
        server.authUser = null;
      }
    },
    refreshIdToken: async () => {
      await call("auth.refreshIdToken");
      return server.session;
    },
    authWithEmailAndPassword: (
      email: string,
      _password: string,
      method: string,
    ) => signIn("auth.authWithEmailAndPassword", `${email} ${method}`),
    signInWithPasswordOrChallenge: async (email: string) => {
      if (server.challenge) return { challenge: server.challenge };
      return { user: await signIn("auth.signInWithPassword", email) };
    },
    signInWithSecondFactor: async (verification: { code: string }) => ({
      user: await signIn("auth.signInWithSecondFactor", verification.code),
      session: completedSession(),
    }),
    getTwoFactorStatus: async () => {
      await call("auth.getTwoFactorStatus");
      return { available: true, enabled: false, requiresPassword: true };
    },
    enableTwoFactor: () => call("auth.enableTwoFactor"),
    verifyTwoFactorEnrollment: () => call("auth.verifyTwoFactorEnrollment"),
    disableTwoFactor: () => call("auth.disableTwoFactor"),
    resetPasswordWithToken: (token: string, password: string) =>
      call("auth.resetPasswordWithToken", `${token} ${password}`),
    convertAnonymousUserWithEmailAndPassword: (email: string) =>
      signIn("auth.convertAnonymousUser", email),
    signInAnonymously: (params?: unknown) =>
      signIn("auth.signInAnonymously", params ? JSON.stringify(params) : ""),
    loginWithCustomToken: (payload: AuthSessionPayload) =>
      signIn("auth.loginWithCustomToken", payload.accessToken),
    loginWithOAuth: (provider: string) =>
      signIn("auth.loginWithOAuth", provider),
    completeOAuthFromCallbackUrl: async (url: string) => {
      const user = await signIn("auth.completeOAuthFromCallbackUrl", url);
      return { ...completedSession(), user };
    },
    signInWithOAuth: async (provider: string) => {
      await call("auth.signInWithOAuth", provider);
      return { url: `https://sign-in.example/${provider}` };
    },
    linkOAuthIdentity: async (
      provider: string,
      { userId }: { userId: string },
    ) => {
      if (server.authUser?.uid !== userId) throw new AccountChangedError();
      await call("auth.linkOAuthIdentity", provider);
      return { url: `https://link.example/${provider}` };
    },
    getCurrentSession: async ({ userId }: { userId: string }) =>
      server.authUser?.uid === userId ? server.session : null,
    signOut: async () => {
      await call("auth.signOut");
      server.authUser = null;
    },
    getCurrentSessionId: async () =>
      server.authUser ? server.sessionId : null,
    linkExtensionSession: () => call("auth.linkExtensionSession"),
    unlinkExtensionSession: () => call("auth.unlinkExtensionSession"),
    restoreLinkedExtensionSession: async () => {
      await call("auth.restoreLinkedExtensionSession");
      if (!server.linkedSession) return null;
      server.authUser = server.linkedSession.user;
      return { user: server.linkedSession.user, session: server.session };
    },
  };

  const callFunction = async (
    name: string,
    input: unknown,
    callOptions?: unknown,
  ) => {
    await call(
      `function.${name}`,
      [input, callOptions]
        .filter((part) => part !== undefined)
        .map((part) => JSON.stringify(part))
        .join(" "),
    );
    return server.functionResults[name];
  };

  const extensionStorage =
    options.sharedBrowser?.storage ?? new Map<string, unknown>();
  const cacheKey = "memex-auth-current-user-cache-v1";
  if (options.cachedUser !== undefined) {
    extensionStorage.set(cacheKey, { user: options.cachedUser });
  }
  if (options.linkedSessionId) {
    extensionStorage.set(
      "memex-auth-extension-link-session-v1",
      options.linkedSessionId,
    );
  }
  const describe = (value: unknown) =>
    typeof value === "string" ? value : (value as { user: UserDoc }).user.id;
  const storageArea = {
    get: async (key: string) => ({ [key]: extensionStorage.get(key) }),
    set: async (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) {
        const name = key === cacheKey ? "cache.set" : "linkedSession.set";
        await call(name, describe(value));
        extensionStorage.set(key, value);
      }
    },
    remove: async (key: string) => {
      await call("cache.remove");
      extensionStorage.delete(key);
    },
  } as unknown as BrowserStorageArea;

  const tabs = [...(options.tabs ?? [])];
  const tabMethods = new Set<AuthBrowserTabMethod>(
    options.tabMethods ?? ["create", "query", "get", "update", "remove"],
  );
  const extensionBrowser: Deps["extensionBrowser"] = {
    hasTabs: () => true,
    hasTabMethod: (method) => tabMethods.has(method),
    createTab: async (params) => {
      await call("tabs.create", params.url);
      return { id: 900, windowId: 9, url: params.url };
    },
    queryTabs: async () => {
      if (failures.has("tabs.query")) throw failures.get("tabs.query");
      return tabs;
    },
    getTab: async (tabId) => {
      const tab = tabs.find(({ id }) => id === tabId);
      if (!tab) throw new Error("No tab with that id");
      return tab;
    },
    updateTab: (tabId, params) =>
      call("tabs.update", `${tabId} ${JSON.stringify(params)}`),
    removeTab: (tabId) => call("tabs.remove", `${tabId}`),
    hasWindowUpdate: () => true,
    updateWindow: (windowId, params) =>
      call("windows.update", `${windowId} ${JSON.stringify(params)}`),
    hasWindowOpenedEvent: () => true,
    addWindowOpenedListener: (listener) => void windowsOpened.add(listener),
    removeWindowOpenedListener: (listener) =>
      void windowsOpened.handlers.delete(listener),
    hasCompletedNavigationEvent: () => options.sessionLink === true,
    ensureOffscreenRuntime: () => call("offscreen.ensure"),
  };

  const report = (name: string) => (error: unknown, context?: unknown) => {
    const detail =
      error instanceof Error
        ? `${error.message} | ${(context as { context: string }).context}`
        : error;
    trace.push(`${name} ${detail}`);
  };
  const sessionStorage = new MemoryWebStorage();
  const deps = {
    services: {
      auth,
      cloudFunctions: { call: callFunction, callFunction },
      aiRuntime: { listConnections: () => call("aiRuntime.listConnections") },
      logger: { error: report("log.error"), warn: report("log.warn") },
      errorHandling: { captureError: report("capture") },
      crypto: { randomBytes: (size: number) => new Uint8Array(size).fill(171) },
      webExtension: {
        addRuntimeMessageListener: runtimeMessages.add,
        sendRuntimeMessage: async ({
          message: { requestId, ...message },
        }: {
          message: { requestId: string };
        }) => {
          offscreen.requestId = requestId;
          await call("runtime.send", JSON.stringify(message));
          return { ok: true };
        },
      },
    },
    storage: {
      auth: new AuthStorage({
        sessionStorage:
          options.hasSessionStorage === false ? null : sessionStorage,
        localStorage: null,
      }),
      user: options.userStorage ?? {
        clearUserCache: () => {},
        getUser: async (userId: string) => {
          await call("user.get", userId);
          return readUser(userId);
        },
        getPageUserProfile: async (userId: string) => {
          await call("user.profile", userId);
          const user = readUser(userId);
          if (!user) return null;
          const { id, email: _email, picture: _picture, ...profile } = user;
          return {
            ...profile,
            userId: id,
            entitlements: user.entitlements ?? null,
          };
        },
        getCurrentUserProfileVersion: async (userId: string) => {
          await call("user.version", userId);
          const user = users.get(userId);
          return user
            ? {
                userId,
                updated_at: user.updated_at,
                betaChannel: user.betaChannel === true,
              }
            : null;
        },
        getCurrentUserEntitlement: async (userId: string) => {
          await call("user.entitlement", userId);
          return users.get(userId)?.entitlements ?? null;
        },
        updateUser: async (userId: string, updates: Partial<UserDoc>) => {
          await call(
            "user.update",
            `${userId} ${Object.keys(updates).join(",")}`,
          );
          const user = users.get(userId);
          if (user) users.set(userId, { ...user, ...updates });
        },
        getCurrentUserMemexHandle: async (userId: string) => ({
          userId,
          memexHandle: users.get(userId)?.memexHandle ?? null,
        }),
        getCurrentUserBootBundle: async () => {
          await call("user.bootBundle");
          const user = server.authUser && users.get(server.authUser.uid);
          return {
            userId: server.authUser?.uid ?? "",
            profile: user
              ? { ...user, userId: user.id, entitlements: null }
              : null,
            publicProfile: null,
            libraryResources: { views: [], tags: [], tagFolders: [] },
          };
        },
      },
    },
    extensionBrowser,
    extensionSessionLinkStorage: new AuthExtensionSessionLinkStorage({
      storage: storageArea,
      locks: options.sharedBrowser?.locks,
    }),
    currentUserCacheStorage: new AuthCurrentUserCacheStorage({
      storage: storageArea,
    }),
    contentScriptRpcClient: ({ tabId }: { tabId: number }) => ({
      auth: {
        setCurrentUserEntitlements: (
          _userId: string,
          value: { status: string } | null,
        ) => call("content.entitlements", `${tabId} ${value?.status ?? null}`),
      },
    }),
    optionsScriptRpcClient: ({ tabId }: { tabId: number }) => ({
      auth: {
        handleOAuthSuccess: (result: unknown) =>
          call("options.oauthSuccess", `${tabId} ${JSON.stringify(result)}`),
        handleOAuthError: (provider: string, error: { message: string }) =>
          call("options.oauthError", `${tabId} ${provider} ${error.message}`),
      },
    }),
    getActiveBackendProfile: options.getActiveBackendProfile,
    disableExtensionAuthSync: options.sessionLink !== true,
    isWebApp: options.isWebApp ?? false,
    isObsidian: options.isObsidian ?? false,
  } as unknown as Deps;

  const logic = new AuthBackgroundLogic(deps);
  const events: AuthBackgroundEvent[] = [];
  logic.events.listen((event) => {
    events.push(event);
    trace.push(
      event.type === "authStateChanged"
        ? `event ${event.user?.id ?? null} ${event.hasAuthSession}`
        : `event ${event.type}`,
    );
  });

  return {
    logic,
    deps,
    server,
    users,
    trace,
    events,
    failures,
    tabs,
    authListeners,
    runtimeMessages,
    windowsOpened,
    offscreen,
    /** The offscreen page answers the request that it got last. */
    sendOAuthResult: (message: OAuthResult) =>
      runtimeMessages.send({ requestId: offscreen.requestId, ...message }),
    /** Makes each later call of `name` wait until the returned function runs. */
    hold(name: string) {
      const gate = Promise.withResolvers<void>();
      holds.set(name, gate.promise);
      return () => {
        holds.delete(name);
        gate.resolve();
      };
    },
    /** The trace since the last call, which it clears. */
    takeTrace: () => trace.splice(0),
    cachedUser: () =>
      (extensionStorage.get(cacheKey) as { user: UserDoc } | undefined)?.user ??
      null,
    linkedSessionId: () =>
      extensionStorage.get("memex-auth-extension-link-session-v1") ?? null,
  };
}

/** Lets every promise that can settle without a timer settle. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) await Promise.resolve();
}
