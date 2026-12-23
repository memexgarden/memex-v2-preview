import type { AuthUser } from "@app/common/features/auth/services/types";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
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
  /** Holds the next removal of the stored profile, which then still runs. */
  const holdProfileRemoval = () => {
    const remove = profileCache.remove.bind(profileCache);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.spyOn(profileCache, "remove").mockImplementationOnce(async () => {
      reached.resolve();
      await release.promise;
      await remove();
    });
    return { reached: reached.promise, release: release.resolve };
  };
  return {
    ...app,
    holdProfileRemoval,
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
  t.outside.failures.set(
    "function.initialize-user",
    new Error("initialize-user: User not found"),
  );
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

describe("AuthBackgroundLogic load of a deleted account", () => {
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
    const release = t.outside.hold("auth.signOut");
    const user = t.logic.getCurrentUser();
    await vi.waitFor(() => expect(t.outside.trace).toContain("auth.signOut"));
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
    const removal = t.holdProfileRemoval();
    const user = Promise.allSettled([t.logic.getCurrentUser()]);
    await removal.reached;
    await t.logic.cleanup();
    removal.release();
    await user;
    expect(t.outside.trace).toContain("auth.signOut");
    expect(t.outside.server.authUser).toBeNull();
  });

  it("keeps an account that signs in elsewhere after cleanup", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const removal = t.holdProfileRemoval();
    const old = Promise.allSettled([t.logic.getCurrentUser()]);
    await removal.reached;
    await t.logic.cleanup();
    await t.signIn(t.second);
    removal.release();
    await old;
    expect(t.outside.trace).not.toContain("auth.signOut");
    expect(t.outside.server.authUser?.uid).toBe(t.second.uid);
  });

  it("does not sign out the account that signs in before the sign-out", async () => {
    const t = await setup({ isWebApp: true });
    await t.signIn(t.first);
    await t.logic.initialize();
    await deleteFirstAccount(t);
    const removal = t.holdProfileRemoval();
    const old = t.logic.getCurrentUser();
    await removal.reached;
    await t.signIn(t.second);
    t.outside.authListeners.send(t.second);
    removal.release();
    await expect(old).resolves.toBeNull();
    await vi.waitFor(async () =>
      expect(await t.storedUserId()).toBe(t.second.uid),
    );
    expect(t.outside.trace).not.toContain("auth.signOut");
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
