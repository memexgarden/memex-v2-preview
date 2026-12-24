import type { Session } from "@supabase/supabase-js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { AuthService } from "../services/auth-service";
import { MemexAuthClientService } from "../services/memex-auth-client-service";
import { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";
import { createAuthBackground, settle } from "../utils/test-auth-background";
import { requestFromTab } from "../utils/test-auth-rpc";
import { attachMemexAuthClient } from "../utils/data-client-auth";
import { createInstanceAuthRequest } from "../utils/instance-api";
import { AuthBackgroundLogic } from "./auth-background-logic";
import type { AuthBackgroundEvent, Deps } from "./types";

const ORIGIN = "http://127.0.0.1:54321";
const SESSION_KEY = "session";
const PASSWORD = "password";
// The first test starts the database.
const TIMEOUT = { timeout: 30_000 };

type Requests = "sign-in" | "sign-up" | "sign-out" | "update" | "initialize";

/**
 * The auth Logic, the auth service with its session store, the user storage of
 * the in-process database and the browser storage of the page. Only the
 * answers of the auth server and of the cloud functions are doubles.
 */
async function setup(options: { isNewAccount?: boolean } = {}) {
  const app = await setupSharedReadApp();
  const outside = createAuthBackground({
    tabs: [{ id: 7, windowId: 1 }],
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
    return { reached: reached.promise, release: release.resolve };
  };
  const answer = async (name: Requests) => holds.get(name)?.();
  const withCreationTime = (account: Session): Session => ({
    ...account,
    user: {
      ...account.user,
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
  let serverSession: Session | null = null;
  /** Each account update that the auth server got, with the account of its token. */
  const accountUpdates: { accountId?: string; email?: string }[] = [];
  const openSession = async (account: Session) => {
    await app.switchTo(account);
    serverSession = account;
    return Response.json(account);
  };
  const authServer: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.split("/").at(-1);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "logout") {
      await answer("sign-out");
      await app.db.auth.signOut({ scope: "local" });
      serverSession = null;
      return new Response(null, { status: 204 });
    }
    if (path === "user") {
      const authorization = new Headers(init?.headers).get("Authorization");
      accountUpdates.push({
        accountId: [first, second].find(
          (account) => authorization === `Bearer ${account.access_token}`,
        )?.user.id,
        email: body.email,
      });
      await answer("update");
      return Response.json({ ...serverSession!.user, is_anonymous: false });
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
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
  attachMemexAuthClient(
    deps.db,
    new MemexAuthClientService({
      request: createInstanceAuthRequest(deps),
      storageKey: SESSION_KEY,
      storage: localStorage,
      detectSessionInUrl: false,
      observeStorage: () => () => undefined,
      reportError: (error) => {
        throw error;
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
  const logic = new AuthBackgroundLogic({
    ...outside.deps,
    services: {
      ...outside.deps.services,
      auth: new AuthService(deps),
      cloudFunctions: Object.assign(Object.create(cloudFunctions), { call }),
    },
    storage: { ...outside.deps.storage, user: app.storage.user },
    currentUserCacheStorage: profileCache,
  });
  onTestFinished(() => logic.cleanup());
  const events: AuthBackgroundEvent[] = [];
  logic.events.listen((event) => void events.push(event));
  await logic.initialize();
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
  const { holdNext: holdProfileRow, ...accounts } = app;
  return {
    ...accounts,
    holdProfileRow,
    accountUpdates,
    outside,
    logic,
    events,
    pageStorage,
    first,
    second,
    guest,
    holdNext,
    holdProfileStore,
    signIn,
    usedAccounts,
    expectAccount,
  };
}

type App = Awaited<ReturnType<typeof setup>>;

/** Holds the row of the profile after the database answered. */
const holdProfileRead = (t: App) => t.holdProfileRow("user_profiles");
/** The result or the failure, so that a test can check the accounts first. */
const settled = (work: Promise<unknown>) =>
  work.catch((error: unknown) => error);

describe(
  "AuthBackgroundLogic with two sign-ins at the same time",
  TIMEOUT,
  () => {
    it("signs in with the session, the profile and the event of one account", async () => {
      const t = await setup();
      const user = await t.signIn(t.first);
      expect(user).toMatchObject({ id: t.first.user.id, isNewUser: false });
      await t.expectAccount(t.first.user.id);
    });

    it.each([
      {
        wait: "the initialization of its account",
        hold: (t: App) => t.holdNext("initialize"),
      },
      { wait: "the read of its profile", hold: holdProfileRead },
      {
        wait: "the store of its profile",
        hold: (t: App) => t.holdProfileStore(),
      },
    ])(
      "keeps the newest account when the older sign-in waits for $wait",
      async ({ hold }) => {
        const t = await setup();
        const gate = hold(t);
        const older = settled(t.signIn(t.first));
        await gate.reached;
        await t.signIn(t.second);
        gate.release();
        const result = await older;
        await t.expectAccount(t.second.user.id);
        expect(result).toBeInstanceOf(AccountChangedError);
      },
    );

    it("keeps the newest account when the auth server answers the older sign-in late", async () => {
      const t = await setup();
      const gate = t.holdNext("sign-in");
      const older = settled(t.signIn(t.first));
      await gate.reached;
      const newest = t.signIn(t.second);
      gate.release();
      await newest;
      await older;
      await t.expectAccount(t.second.user.id);
    });

    it("does not send the tab of the older sign-in to the start page", async () => {
      const t = await setup({ isNewAccount: true });
      const gate = holdProfileRead(t);
      const older = requestFromTab(t.logic, 7)("authWithEmailAndPassword", [
        t.first.user.email,
        PASSWORD,
        "login",
      ]);
      await gate.reached;
      await t.signIn(t.second);
      gate.release();
      expect((await older).error).toBeDefined();
      expect(
        t.outside.trace.filter((entry) => entry.startsWith("tabs.update")),
      ).toEqual([]);
      await t.expectAccount(t.second.user.id);
    });

    it.each([
      {
        name: "guest sign-in",
        start: (t: App) => t.logic.ensureAnonymousUser(),
      },
      {
        name: "shared invite",
        start: (t: App) =>
          t.logic.ensureAnonymousUserForSharedInvite({ key: "key" }),
      },
    ])("keeps the newest account when a $name ends late", async ({ start }) => {
      const t = await setup();
      t.outside.server.functionResults["initialize-user"] = {
        ok: true,
        sharedInvite: {},
      };
      const gate = t.holdNext("initialize");
      const older = settled(start(t));
      await gate.reached;
      await t.signIn(t.second);
      gate.release();
      const result = await older;
      await t.expectAccount(t.second.user.id);
      expect(result).toBeInstanceOf(AccountChangedError);
    });

    it("changes no other account when one signs in before the sign-up of a guest is sent", async () => {
      const t = await setup();
      await t.logic.ensureAnonymousUser();
      const gate = t.holdNext("sign-in");
      const signUp = settled(
        t.logic.convertAnonymousUserWithEmailAndPassword(
          t.first.user.email!,
          PASSWORD,
        ),
      );
      const newest = settled(t.signIn(t.second));
      await gate.reached;
      gate.release();
      const result = await signUp;
      expect(t.accountUpdates).toEqual([]);
      expect(result).toBeInstanceOf(AccountChangedError);
      expect(await newest).toMatchObject({ id: t.second.user.id });
      await t.expectAccount(t.second.user.id);
    });

    it("sends the sign-up of a guest with the session of the guest", async () => {
      const t = await setup();
      await t.logic.ensureAnonymousUser();
      await t.logic.convertAnonymousUserWithEmailAndPassword(
        t.first.user.email!,
        PASSWORD,
      );
      expect(t.accountUpdates).toEqual([
        { accountId: t.guest.user.id, email: t.first.user.email },
      ]);
    });

    it("keeps the newest account when the sign-up of a guest ends late", async () => {
      const t = await setup();
      await t.logic.ensureAnonymousUser();
      const gate = t.holdNext("initialize");
      const older = settled(
        t.logic.convertAnonymousUserWithEmailAndPassword(
          t.first.user.email!,
          PASSWORD,
        ),
      );
      await gate.reached;
      await t.signIn(t.second);
      gate.release();
      const result = await older;
      await t.expectAccount(t.second.user.id);
      expect(result).toBeInstanceOf(AccountChangedError);
    });
  },
);

describe(
  "AuthBackgroundLogic with a sign-out during a sign-in",
  TIMEOUT,
  () => {
    it.each(["before", "after"])(
      "stays signed out when the sign-in continues %s the end of the sign-out",
      async (moment) => {
        const t = await setup();
        const gate = holdProfileRead(t);
        const signOutAnswer = t.holdNext("sign-out");
        const signIn = settled(t.signIn(t.first));
        await gate.reached;
        // The profile load of the new session announces the account first.
        const signedIn = () => t.events.filter((e) => "user" in e && e.user);
        await vi.waitFor(() => expect(signedIn()).toHaveLength(1), {
          timeout: 5_000,
        });
        const signOut = t.logic.signOut();
        await signOutAnswer.reached;
        if (moment === "after") {
          signOutAnswer.release();
          await signOut;
        }
        gate.release();
        const result = await signIn;
        signOutAnswer.release();
        await signOut;
        await settle();
        expect(await t.usedAccounts()).toMatchObject({
          session: undefined,
          memory: undefined,
          stored: undefined,
        });
        expect(signedIn()).toHaveLength(1);
        expect(result).toBeInstanceOf(AccountChangedError);
      },
    );

    it("signs in again after the sign-out", async () => {
      const t = await setup();
      await t.signIn(t.first);
      await t.logic.signOut();
      await t.signIn(t.second);
      await t.expectAccount(t.second.user.id);
    });
  },
);

describe(
  "AuthBackgroundLogic with a failed store of the profile",
  TIMEOUT,
  () => {
    it("rejects the sign-in and announces no account", async () => {
      const t = await setup();
      const full = new DOMException(
        "The storage is full.",
        "QuotaExceededError",
      );
      vi.spyOn(t.pageStorage, "setItem").mockImplementation(() => {
        throw full;
      });
      await expect(t.signIn(t.first)).rejects.toBe(full);
      expect(t.events.filter((event) => "user" in event && event.user)).toEqual(
        [],
      );
    });
  },
);

describe(
  "AuthBackgroundLogic account results after an account change",
  TIMEOUT,
  () => {
    const entitlements = {
      createdAt: 1,
      updatedAt: 2,
      status: "active",
    } as const satisfies UserDoc["entitlements"];

    it.each(["another account signs in", "the user signs out"])(
      "does not announce entitlements when %s during their store",
      async (change) => {
        const t = await setup();
        await t.signIn(t.first);
        await settle();
        const store = t.holdProfileStore();
        const update = t.logic.setCurrentUserEntitlements(entitlements);
        await store.reached;
        if (change === "the user signs out") await t.logic.signOut();
        else await t.signIn(t.second);
        await settle();
        const events = t.events.length;
        store.release();
        await update;
        expect(t.events.slice(events)).toEqual([]);
        expect(
          t.outside.trace.filter((entry) => entry.startsWith("content.")),
        ).toEqual([]);
        const id =
          change === "the user signs out" ? undefined : t.second.user.id;
        expect(await t.usedAccounts()).toMatchObject({
          session: id,
          memory: id,
          stored: id,
        });
      },
    );

    it("keeps the profile of an account that signs in during a deletion", async () => {
      const t = await setup();
      await t.signIn(t.first);
      const release = t.outside.hold("function.delete-user-account");
      const deletion = t.logic.deleteAccount();
      await vi.waitFor(() =>
        expect(t.outside.trace).toContain("function.delete-user-account {}"),
      );
      await t.signIn(t.second);
      release();
      await deletion;
      await t.expectAccount(t.second.user.id);
    });
  },
);
