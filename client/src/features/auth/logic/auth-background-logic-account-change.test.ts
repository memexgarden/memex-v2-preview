import type { AuthUser } from "@app/common/features/auth/services/types";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { AuthCurrentUserCacheStorage } from "../storage/auth-current-user-cache-storage";
import {
  authUser,
  createAuthBackground,
  settle,
  type AuthBackgroundTestOptions,
} from "../utils/test-auth-background";
import { AuthBackgroundLogic } from "./auth-background-logic";
import type { AuthBackgroundEvent } from "./types";

const PROFILE = "memex_get_page_user_profile";

/**
 * The auth Logic on the real user storage of the in-process database and the
 * browser storage of the page. Only the outside services are fakes.
 */
async function setup(options: AuthBackgroundTestOptions = {}) {
  const app = await setupSharedReadApp();
  const outside = createAuthBackground(options);
  const profileCache = new AuthCurrentUserCacheStorage({
    storage: new WebChromeLocalStorage({ storage: localStorage }),
  });
  const logic = new AuthBackgroundLogic({
    ...outside.deps,
    storage: { ...outside.deps.storage, user: app.storage.user },
    currentUserCacheStorage: profileCache,
  });
  onTestFinished(() => logic.cleanup());
  const events: AuthBackgroundEvent[] = [];
  logic.events.listen((event) => void events.push(event));
  const first = authUser(app.first.user.id);
  const second = authUser(app.second.user.id);
  const signIn = async (user: AuthUser) => {
    await app.switchTo(user.uid === second.uid ? app.second : app.first);
    outside.server.authUser = user;
  };
  const readsOf = (path: string) =>
    app.paths.filter((entry) => entry === path).length;
  const storedUserId = async () => (await profileCache.get())?.user.id;
  const createGate = () => {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    return { reached, release };
  };
  /** Holds the answer of the next read of the stored profile. */
  const holdProfileRestore = () => {
    const get = profileCache.get.bind(profileCache);
    const { reached, release } = createGate();
    vi.spyOn(profileCache, "get").mockImplementationOnce(async () => {
      const stored = await get();
      reached.resolve();
      await release.promise;
      return stored;
    });
    return { reached: reached.promise, release: release.resolve };
  };
  /** Holds the end of the next write of the stored profile. */
  const holdProfileStore = () => {
    const set = profileCache.set.bind(profileCache);
    const { reached, release } = createGate();
    vi.spyOn(profileCache, "set").mockImplementationOnce(async (value) => {
      await set(value);
      reached.resolve();
      await release.promise;
    });
    return { reached: reached.promise, release: release.resolve };
  };
  /** The account whose profile the background has, stores and announced last. */
  const usedAccount = async () => ({
    memory: (await logic.getCachedCurrentUser())?.id,
    stored: await storedUserId(),
    announced: events.findLast((event) => event.type === "authStateChanged")
      ?.user?.id,
  });
  const changeAccount = async () => {
    await signIn(second);
    outside.authListeners.send(second);
    await vi.waitFor(async () =>
      expect(await usedAccount()).toEqual({
        memory: second.uid,
        stored: second.uid,
        announced: second.uid,
      }),
    );
  };
  return {
    ...app,
    profileCache,
    holdProfileRestore,
    holdProfileStore,
    usedAccount,
    changeAccount,
    outside,
    logic,
    events,
    first,
    second,
    signIn,
    readsOf,
    storedUserId,
  };
}

/** Deletes the account of the first user and opens the sign-in callback. */
async function deleteFirstAccount(t: Awaited<ReturnType<typeof setup>>) {
  await t.sql.query("delete from public.user_profiles where id = $1", [
    t.first.uid,
  ]);
  window.history.replaceState(null, "", "/auth");
  t.outside.failures.set("function.initialize-user", new Error("Unauthorized"));
  t.outside.server.isSessionGone = true;
}

describe("AuthBackgroundLogic reads across account changes", () => {
  it("reads the session again after cleanup and discards the old profile", async () => {
    const t = await setup();
    await t.logic.initialize();
    const gate = t.holdNext(PROFILE);
    t.outside.authListeners.send(t.first);
    await gate.reached;
    await t.logic.cleanup();
    expect(t.outside.authListeners.handlers.size).toBe(0);
    await t.logic.initialize();
    expect(t.outside.authListeners.handlers.size).toBe(1);
    gate.release();
    await settle();
    expect(await t.storedUserId()).toBeUndefined();
    await expect(t.logic.getCurrentAuthUser()).resolves.toBeNull();
    t.outside.authListeners.send(t.first);
    await vi.waitFor(async () =>
      expect(await t.storedUserId()).toBe(t.first.uid),
    );
  });

  it.each(["first read", "account event"])(
    "keeps a profile load that the %s confirms",
    async (confirmation) => {
      const t = await setup();
      if (confirmation === "account event") await t.logic.initialize();
      await t.signIn(t.first);
      const reads = t.readsOf(PROFILE);
      const gate = t.holdNext(PROFILE);
      const user = t.logic.getCurrentUser();
      await gate.reached;
      if (confirmation === "account event") {
        t.outside.authListeners.send(t.first);
      } else await t.logic.initialize();
      gate.release();
      expect((await user)?.id).toBe(t.first.uid);
      expect(t.readsOf(PROFILE) - reads).toBe(1);
      expect(await t.storedUserId()).toBe(t.first.uid);
    },
  );

  it("keeps a profile load when the first session read fails", async () => {
    const t = await setup();
    await t.signIn(t.first);
    const gate = t.holdNext(PROFILE);
    const user = t.logic.getCurrentUser();
    await gate.reached;
    t.outside.failures.set("auth.getCurrentUser", new Error("offline"));
    await t.logic.initialize();
    gate.release();
    expect((await user)?.id).toBe(t.first.uid);
  });

  it("keeps the stored profile when cleanup cancels its check", async () => {
    const t = await setup();
    await t.signIn(t.first);
    await t.logic.getCurrentUser();
    await t.logic.initialize();
    t.events.length = 0;
    const gate = t.holdNext("memex_get_current_user_profile_version");
    const profile = expect(
      t.logic.hydrateCurrentUserProfile(),
    ).rejects.toBeInstanceOf(DOMException);
    await gate.reached;
    await t.logic.cleanup();
    await profile;
    gate.release();
    await settle();
    expect(await t.storedUserId()).toBe(t.first.uid);
    expect(t.events).toEqual([]);
  });

  it("keeps the stored profile when cleanup cancels the session read", async () => {
    const t = await setup({
      isWebApp: true,
      sessionLink: true,
      getActiveBackendProfile: vi.fn(),
    });
    await t.signIn(t.first);
    await t.logic.getCurrentUser();
    t.outside.server.authUser = null;
    t.events.length = 0;
    const release = t.outside.hold("auth.restoreLinkedExtensionSession");
    const cancelled = expect(t.logic.initialize()).rejects.toBeInstanceOf(
      InitializationCancelledError,
    );
    await settle();
    const profile = expect(
      t.logic.hydrateCurrentUserProfile(),
    ).rejects.toBeInstanceOf(DOMException);
    await t.logic.cleanup();
    await Promise.all([cancelled, profile]);
    release();
    await settle();
    expect(await t.storedUserId()).toBe(t.first.uid);
    expect(t.events).toEqual([]);
  });

  it.each(["answers", "fails"])(
    "refreshes the account that signs in while the old read %s",
    async (outcome) => {
      const t = await setup();
      await t.signIn(t.first);
      await t.logic.initialize();
      const gate = t.holdNext(PROFILE);
      const refreshed = t.logic.refreshCurrentUser();
      await gate.reached;
      await t.signIn(t.second);
      t.outside.authListeners.send(t.second);
      if (outcome === "answers") gate.release();
      else gate.fail(new Error("offline"));
      expect((await refreshed)?.id).toBe(t.second.uid);
      await settle();
      expect(await t.storedUserId()).toBe(t.second.uid);
    },
  );
});

describe("AuthBackgroundLogic late steps of the account before", () => {
  type App = Awaited<ReturnType<typeof setup>>;
  const expectSecondAccount = async (t: App) => {
    await settle();
    expect(await t.usedAccount()).toEqual({
      memory: t.second.uid,
      stored: t.second.uid,
      announced: t.second.uid,
    });
  };

  it.each([
    {
      reader: "current user",
      read: (t: App) => t.logic.getCurrentUser(),
      answer: (t: App) => t.second.uid,
    },
    {
      reader: "boot bundle",
      read: async (t: App) =>
        (await t.logic.hydrateCurrentUserBootBundle())?.user ?? null,
      answer: () => undefined,
    },
    {
      reader: "onboarding path",
      read: async (t: App) => {
        const path = createInitialOnboardingPath();
        await t.logic.updateCachedCurrentUserOnboardingPath(path);
        return null;
      },
      answer: () => undefined,
    },
  ])(
    "does not restore the old profile for the $reader",
    async ({ read, answer }) => {
      const t = await setup();
      await t.signIn(t.first);
      await t.profileCache.set({ user: t.firstUser });
      await t.logic.initialize();
      const restore = t.holdProfileRestore();
      const result = read(t);
      await restore.reached;
      await t.changeAccount();
      restore.release();
      expect((await result)?.id).toBe(answer(t));
      await expectSecondAccount(t);
    },
  );

  it("does not store the old profile after an X bot claim", async () => {
    const t = await setup();
    await t.signIn(t.first);
    await t.logic.initialize();
    t.outside.server.functionResults["claim-twitter-bot-account"] = {
      claimed: true,
    };
    const profile = t.holdNext(PROFILE);
    const claim = t.logic.claimTwitterBotAccount({});
    await profile.reached;
    await t.changeAccount();
    profile.release();
    await expect(claim).resolves.toEqual({ claimed: true });
    await expectSecondAccount(t);
  });

  it("does not announce an old profile whose storage ends late", async () => {
    const t = await setup();
    await t.signIn(t.first);
    await t.logic.initialize();
    const store = t.holdProfileStore();
    const claim = t.logic.claimTwitterBotAccount({});
    await store.reached;
    await t.changeAccount();
    store.release();
    await claim;
    await expectSecondAccount(t);
  });

  it("does not claim an X bot for an account that signs in before the request", async () => {
    const t = await setup();
    await t.logic.initialize();
    await t.signIn(t.first);
    const { auth } = t.outside.deps.services;
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      const user = await getCurrentUser();
      await t.signIn(t.second);
      return user;
    };

    await expect(t.logic.claimTwitterBotAccount({})).rejects.toThrow(
      "Your account changed.",
    );

    expect(t.outside.trace.join()).not.toContain("claim-twitter-bot-account");
  });

  it("does not claim an X bot for an account that the page does not know yet", async () => {
    const t = await setup();
    await t.logic.initialize();
    await t.signIn(t.second);

    await expect(
      t.logic.claimTwitterBotAccount({ expectedUserId: t.first.uid }),
    ).rejects.toThrow("Your account changed.");

    expect(t.outside.trace.join()).not.toContain("claim-twitter-bot-account");
  });

  it("ends an X sign-in when another account signs in during the claim", async () => {
    const t = await setup();
    await t.logic.initialize();
    t.outside.server.signInAs = t.first;
    t.outside.server.completedProviderId = "twitter";
    const release = t.outside.hold("function.claim-twitter-bot-account");
    const signIn = expect(
      t.logic.completeOAuthFromCallbackUrl("https://callback"),
    ).rejects.toThrow("Your account changed.");
    await vi.waitFor(() =>
      expect(t.outside.trace.join()).toContain("claim-twitter-bot-account"),
    );
    await t.changeAccount();
    const reads = t.readsOf(PROFILE);
    release();
    await signIn;
    await expectSecondAccount(t);
    expect(t.readsOf(PROFILE)).toBe(reads);
  });
});

describe("AuthBackgroundLogic load of a deleted account", () => {
  const SESSION_CHECK = "auth.authStateReady";
  const signedOut = {
    type: "authStateChanged",
    user: null,
    hasAuthSession: false,
  };

  it("reports the end of the session when its sign-out event comes first", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const release = t.outside.hold(SESSION_CHECK);
    const user = t.logic.getCurrentUser();
    await vi.waitFor(() => expect(t.outside.trace).toContain(SESSION_CHECK));
    t.outside.authListeners.send(null);
    release();
    await expect(user).resolves.toBeNull();
    expect(t.events).toEqual([signedOut]);
  });

  it("finishes the sign-out when cleanup starts before it", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const release = t.outside.hold(SESSION_CHECK);
    const user = Promise.allSettled([t.logic.getCurrentUser()]);
    await vi.waitFor(() => expect(t.outside.trace).toContain(SESSION_CHECK));
    await t.logic.cleanup();
    release();
    await user;
    expect(t.outside.server.authUser).toBeNull();
  });

  it("keeps an account that signs in elsewhere after cleanup", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const release = t.outside.hold(SESSION_CHECK);
    const old = Promise.allSettled([t.logic.getCurrentUser()]);
    await vi.waitFor(() => expect(t.outside.trace).toContain(SESSION_CHECK));
    await t.logic.cleanup();
    await t.signIn(t.second);
    release();
    await old;
    expect(t.outside.server.authUser?.uid).toBe(t.second.uid);
  });

  it("does not sign out the account that signs in before the sign-out", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const release = t.outside.hold(SESSION_CHECK);
    const old = t.logic.getCurrentUser();
    await vi.waitFor(() => expect(t.outside.trace).toContain(SESSION_CHECK));
    await t.signIn(t.second);
    t.outside.authListeners.send(t.second);
    release();
    await expect(old).resolves.toBeNull();
    await vi.waitFor(async () =>
      expect(await t.storedUserId()).toBe(t.second.uid),
    );
    expect(t.outside.server.authUser?.uid).toBe(t.second.uid);
  });

  it.each(["hydrateCurrentUserProfile", "refreshCurrentUser"] as const)(
    "%s stops the profile request of the account that signs out",
    async (method) => {
      const t = await setup();
      await t.signIn(t.first);
      await t.logic.initialize();
      const gate = t.holdNext(PROFILE);
      const read = t.logic[method]();
      const request = await gate.reached;
      await t.signIn(t.second);
      t.outside.authListeners.send(t.second);
      await vi.waitFor(() => expect(request.signal.aborted).toBe(true));
      await read;
      await vi.waitFor(async () =>
        expect(await t.storedUserId()).toBe(t.second.uid),
      );
      expect(t.outside.trace.join()).not.toContain("log.warn");
    },
  );

  it("stops the handle request when the module closes", async () => {
    const t = await setup();
    await t.signIn(t.first);
    const gate = t.holdNext("memex_get_current_user_memex_handle");
    const handle = expect(
      t.logic.getCurrentUserMemexHandle(),
    ).rejects.toMatchObject({ name: "AbortError" });
    const request = await gate.reached;
    await t.logic.cleanup();
    await handle;
    expect(request.signal.aborted).toBe(true);
  });
});
