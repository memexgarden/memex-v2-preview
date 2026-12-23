import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authUser,
  createAuthBackground,
  settle,
  userDoc,
} from "../utils/test-auth-background";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthBackgroundLogic reads across account changes", () => {
  it("reads the session again after cleanup and discards the old profile", async () => {
    const t = createAuthBackground();
    await t.logic.initialize();
    const release = t.hold("user.profile");
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    t.users.set(account.uid, userDoc(account.uid));
    t.authListeners.send(account);
    await settle();
    await t.logic.cleanup();
    expect(t.authListeners.handlers.size).toBe(0);
    await t.logic.initialize();
    expect(t.authListeners.handlers.size).toBe(1);
    release();
    await settle();
    expect(t.cachedUser()).toBeNull();
    await expect(t.logic.getCurrentAuthUser()).resolves.toBeNull();
    t.authListeners.send(account);
    await settle();
    expect(t.cachedUser()?.id).toBe(account.uid);
    await t.logic.cleanup();
  });

  it.each(["first read", "account event"])(
    "keeps a profile load that the %s confirms",
    async (confirmation) => {
      const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
      const t = createAuthBackground({ users: [userDoc(account.uid)] });
      if (confirmation === "account event") await t.logic.initialize();
      t.server.authUser = account;
      const release = t.hold("user.profile");
      const user = t.logic.getCurrentUser();
      await settle();
      if (confirmation === "account event") t.authListeners.send(account);
      else await t.logic.initialize();
      release();
      expect((await user)?.id).toBe(account.uid);
      expect(
        t.trace.filter((entry) => entry.startsWith("user.profile")),
      ).toEqual([`user.profile ${account.uid}`]);
      await t.logic.cleanup();
    },
  );

  it("keeps a profile load when the first session read fails", async () => {
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    const t = createAuthBackground({
      signedInAs: account,
      users: [userDoc(account.uid)],
    });
    const release = t.hold("user.profile");
    const user = t.logic.getCurrentUser();
    await settle();
    t.failures.set("auth.getCurrentUser", new Error("offline"));
    await t.logic.initialize();
    release();
    expect((await user)?.id).toBe(account.uid);
    await t.logic.cleanup();
  });

  it("does not report a cancelled profile load as signed out", async () => {
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    const t = createAuthBackground({
      signedInAs: account,
      cachedUser: userDoc(account.uid),
    });
    await t.logic.initialize();
    const release = t.hold("user.version");
    const profile = expect(
      t.logic.hydrateCurrentUserProfile(),
    ).rejects.toBeInstanceOf(DOMException);
    await settle();
    await t.logic.cleanup();
    await profile;
    release();
    await settle();
    expect(t.cachedUser()?.id).toBe(account.uid);
    expect(t.events).toEqual([]);
  });

  it.each([null, new Error("offline")])(
    "refreshes the account that signs in during a refresh (old failure: %s)",
    async (failure) => {
      const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
      const t = createAuthBackground({
        signedInAs: authUser("a"),
        users: [userDoc("a"), userDoc(account.uid)],
      });
      await t.logic.initialize();
      const profiles = t.hold("user.profile");
      const refreshed = t.logic.refreshCurrentUser();
      await settle();
      // Only the read of the old account fails.
      if (failure) t.failures.set("user.profile", failure);
      profiles();
      t.server.authUser = account;
      t.authListeners.send(account);
      await Promise.resolve();
      await Promise.resolve();
      t.failures.clear();
      expect((await refreshed)?.id).toBe(account.uid);
      expect(t.cachedUser()?.id).toBe(account.uid);
      await t.logic.cleanup();
    },
  );

  it("reports a deleted account when its sign-out event comes first", async () => {
    vi.stubGlobal("window", { location: { pathname: "/auth", search: "" } });
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    const t = createAuthBackground({ isWebApp: true, signedInAs: account });
    await t.logic.initialize();
    t.failures.set(
      "function.initialize-user",
      new Error("initialize-user: User not found"),
    );
    const release = t.hold("auth.signOut");
    const user = t.logic.getCurrentUser();
    await settle();
    expect(t.trace).toContain("auth.signOut");
    t.authListeners.send(null);
    release();
    await expect(user).resolves.toBeNull();
    expect(t.events).toEqual([
      { type: "authStateChanged", user: null, hasAuthSession: false },
    ]);
    await t.logic.cleanup();
  });

  it("keeps the next account when a deleted account is cleared", async () => {
    vi.stubGlobal("window", { location: { pathname: "/auth", search: "" } });
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    const t = createAuthBackground({
      isWebApp: true,
      signedInAs: authUser("a"),
      users: [userDoc(account.uid)],
    });
    await t.logic.initialize();
    t.failures.set(
      "function.initialize-user",
      new Error("initialize-user: User not found"),
    );
    const release = t.hold("cache.remove");
    const old = t.logic.getCurrentUser();
    await settle();
    t.server.authUser = account;
    t.authListeners.send(account);
    release();
    await expect(old).resolves.toBeNull();
    await settle();
    expect(t.trace).not.toContain("auth.signOut");
    expect(t.cachedUser()?.id).toBe(account.uid);
    await t.logic.cleanup();
  });
});
