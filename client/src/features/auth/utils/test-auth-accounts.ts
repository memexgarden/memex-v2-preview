import type { Session } from "@supabase/supabase-js";
import { expect, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { AuthBackgroundLogic } from "../logic/auth-background-logic";
import type { AuthBackgroundEvent, Deps } from "../logic/types";
import { AuthService } from "../services/auth-service";
import { MemexAuthClientService } from "../services/memex-auth-client-service";
import { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";
import { attachMemexAuthClient } from "./data-client-auth";
import { createInstanceAuthRequest } from "./instance-api";
import {
  createAuthBackground,
  session,
  settle,
  type AuthBackgroundTestOptions,
} from "./test-auth-background";

export const ORIGIN = "http://127.0.0.1:54321";
export const SESSION_KEY = "session";
export const PASSWORD = "password";

type Requests =
  | "sign-in"
  | "sign-up"
  | "sign-out"
  | "update"
  | "initialize"
  | "factor-change"
  | "link"
  | "unlink"
  | "link-session";

/**
 * The auth Logic, the auth service with its session store, the user storage of
 * the in-process database and the browser storage of the page. Only the
 * answers of the auth server and of the cloud functions are doubles.
 */
export async function setupAuthAccounts(
  options: {
    isNewAccount?: boolean;
    /** The sign-in method of both accounts; without it an email address. */
    provider?: string;
    /** The auth server knows a sign-in link of the first account. */
    hasLink?: boolean;
    /** False leaves the start of the Logic to the test. */
    isStarted?: boolean;
    outside?: AuthBackgroundTestOptions;
  } = {},
) {
  const app = await setupSharedReadApp();
  const outside = createAuthBackground({
    tabs: [{ id: 7, windowId: 1 }],
    ...options.outside,
  });
  const holds = new Map<Requests, () => Promise<void>>();
  /** Holds the next answer to one kind of request. */
  const holdNext = (name: Requests) => {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    holds.set(name, () => {
      holds.delete(name);
      reached.resolve();
      return release.promise;
    });
    return {
      reached: reached.promise,
      release: release.resolve,
      fail: release.reject,
    };
  };
  const answer = async (name: Requests) => holds.get(name)?.();
  const withCreationTime = (account: Session): Session => ({
    ...account,
    user: {
      ...account.user,
      app_metadata: { provider: options.provider },
      created_at: options.isNewAccount
        ? new Date().toISOString()
        : "2020-01-01T00:00:00.000Z",
    },
  });
  const first = withCreationTime(app.first);
  const second = withCreationTime(app.second);
  const guest: Session = {
    ...first,
    user: { ...first.user, is_anonymous: true },
  };
  const accountsByToken = new Map(
    [first, second].map((a) => [a.access_token, a]),
  );
  const server = {
    hasLink: options.hasLink === true,
    /** An expired token cannot be renewed. */
    isOffline: false,
    /** Replaces the answer to a read of the session. */
    answerSessionRead: null as (() => Response | Promise<Response>) | null,
    sessionReads: 0,
  };
  /** Each account update that the auth server got, with the account of its token. */
  const accountUpdates: { accountId?: string; email?: string }[] = [];
  /** Each other change of an account's sign-in, with the account of its token. */
  const securityRequests: { path: string; accountId?: string }[] = [];
  const openSession = async (account: Session) => {
    await app.switchTo(account);
    accountsByToken.set(account.access_token, account);
    return Response.json(account);
  };
  const authServer: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.split("/").at(-1);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const token = new Headers(init?.headers).get("authorization")?.slice(7);
    const caller = accountsByToken.get(token ?? "");
    if (path === "logout") {
      await answer("sign-out");
      await app.db.auth.signOut({ scope: "local" });
      return new Response(null, { status: 204 });
    }
    if (path === "user") {
      if (init?.method === "PUT") {
        accountUpdates.push({ accountId: caller?.user.id, email: body.email });
        await answer("update");
        return Response.json({ ...caller!.user, is_anonymous: false });
      }
      server.sessionReads += 1;
      if (server.answerSessionRead) return server.answerSessionRead();
      await app.switchTo(caller!);
      return Response.json(caller!.user);
    }
    if (path === "extension-link") {
      await answer(init?.method === "POST" ? "link" : "unlink");
      server.hasLink = init?.method === "POST";
      return new Response(null, { status: 204 });
    }
    if (path === "session") {
      if (!server.hasLink) {
        return Response.json(
          { code: "extension_link_not_found" },
          { status: 404 },
        );
      }
      await answer("link-session");
      return Response.json(first);
    }
    if (path === "settings") {
      return Response.json({ memex_auth_provider: "better-auth" });
    }
    if (url.pathname.includes("/mfa/") || path === "authorize") {
      securityRequests.push({ path: path!, accountId: caller?.user.id });
      await answer("factor-change");
      return Response.json({
        ...caller,
        ...(path === "authorize" && { url: "https://provider.example/" }),
        ...(path === "status" && {
          available: true,
          enabled: false,
          requiresPassword: true,
        }),
        ...(path === "enable" && {
          totpURI: "otpauth://totp/test",
          backupCodes: ["code"],
        }),
      });
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      if (server.isOffline) throw new TypeError("Failed to fetch");
      return openSession(
        body.refresh_token === second.refresh_token ? second : first,
      );
    }
    await answer(path === "signup" ? "sign-up" : "sign-in");
    if (!body.email) return openSession(guest);
    return openSession(body.email === second.user.email ? second : first);
  };
  const deps = {
    db: {} as ConstructorParameters<typeof AuthService>[0]["db"],
    getApiUrl: () => ORIGIN,
    getPublishableKey: () => "key",
    fetch: authServer,
  };
  let readStoredSession = () => undefined as void;
  attachMemexAuthClient(
    deps.db,
    new MemexAuthClientService({
      request: createInstanceAuthRequest(deps),
      storageKey: SESSION_KEY,
      storage: localStorage,
      detectSessionInUrl: false,
      observeStorage: (listener) => {
        readStoredSession = listener;
        return () => undefined;
      },
      reportError: (error) => {
        if (!server.isOffline) throw error;
      },
    }),
  );
  const { cloudFunctions } = outside.deps.services;
  const call = (async (name: string, ...input: unknown[]) => {
    if (name === "initialize-user") await answer("initialize");
    return (cloudFunctions.call as (...args: unknown[]) => Promise<unknown>)(
      name,
      ...input,
    );
  }) as Deps["services"]["cloudFunctions"]["call"];
  const pageStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  };
  const storageArea = new WebChromeLocalStorage({ storage: pageStorage });
  const profileCache = new AuthCurrentUserCacheStorage({
    storage: storageArea,
  });
  const authService = new AuthService(deps);
  const logic = new AuthBackgroundLogic({
    ...outside.deps,
    services: {
      ...outside.deps.services,
      auth: authService,
      cloudFunctions: Object.assign(Object.create(cloudFunctions), { call }),
    },
    storage: { ...outside.deps.storage, user: app.storage.user },
    currentUserCacheStorage: profileCache,
  });
  onTestFinished(() => logic.cleanup());
  const events: AuthBackgroundEvent[] = [];
  logic.events.listen((event) => void events.push(event));
  if (options.isStarted !== false) await logic.initialize();
  events.length = 0;
  const signIn = (account: Session) =>
    logic.authWithEmailAndPassword(account.user.email!, PASSWORD, "login");
  /** The account of the session, of the profile and of the last event. */
  const usedAccounts = async () => {
    const session = localStorage.getItem(SESSION_KEY);
    return {
      session: session ? JSON.parse(session).user.id : undefined,
      memory: (await logic.getCachedCurrentUser())?.id,
      stored: (await profileCache.get())?.user.id,
      announced: events.findLast((event) => event.type === "authStateChanged")
        ?.user?.id,
    };
  };
  const expectAccount = async (id: string) => {
    await settle();
    await vi.waitFor(
      async () =>
        expect(await usedAccounts()).toEqual({
          session: id,
          memory: id,
          stored: id,
          announced: id,
        }),
      { timeout: 5_000 },
    );
  };
  /** Holds the browser's answer to each write of the first account's profile. */
  const holdProfileStore = () => {
    const set = storageArea.set.bind(storageArea);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    vi.spyOn(storageArea, "set").mockImplementation(async (values) => {
      await set(values);
      if (!JSON.stringify(values).includes(first.user.id)) return;
      reached.resolve();
      await release.promise;
    });
    return { reached: reached.promise, release: release.resolve };
  };
  /** Another tab of this browser signs out. */
  const signOutElsewhere = () => {
    localStorage.removeItem(SESSION_KEY);
    readStoredSession();
  };
  /** The stored access token of the session is over; its refresh token is not. */
  const expireStoredToken = () => {
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY)!);
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ ...stored, expires_at: 1 }),
    );
  };
  const { holdNext: holdProfileRow, ...accounts } = app;
  return {
    ...accounts,
    holdProfileRow,
    outside,
    authService,
    server,
    accountUpdates,
    securityRequests,
    logic,
    events,
    pageStorage,
    first,
    second,
    guest,
    holdNext,
    holdProfileStore,
    signIn,
    signOutElsewhere,
    expireStoredToken,
    usedAccounts,
    expectAccount,
  };
}

export type AuthAccounts = Awaited<ReturnType<typeof setupAuthAccounts>>;

/** Holds the row of the profile after the database answered. */
export const holdProfileRead = (t: AuthAccounts) =>
  t.holdProfileRow("user_profiles");
/** The result or the failure, so that a test can check the accounts first. */
export const settled = (work: Promise<unknown>) =>
  work.catch((error: unknown) => error);
/** The tokens of an account, as a provider's page or a callback sends them. */
export const tokensOf = (account: Session) =>
  session({
    accessToken: account.access_token,
    refreshToken: account.refresh_token,
  });
