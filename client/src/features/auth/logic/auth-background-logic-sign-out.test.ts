import { describe, expect, it, vi } from "vitest";
import {
  setupAuthAccounts,
  type AuthAccounts,
} from "../utils/test-auth-accounts";
import { settle } from "../utils/test-auth-background";

const signedOut = {
  type: "authStateChanged",
  user: null,
  hasAuthSession: false,
};

/**
 * The account changes that an open page hears of. A sign-in in this tab sends
 * its account again with the finished profile, which is no change.
 */
const announcedAccounts = (t: AuthAccounts) =>
  t.events
    .filter((event) => event.type === "authStateChanged")
    .map((event) => event.user?.id ?? null)
    .filter((id, index, ids) => index === 0 || id !== ids[index - 1]);

async function setupSignedIn() {
  const t = await setupAuthAccounts();
  await t.signIn(t.first);
  await t.expectAccount(t.first.user.id);
  t.events.length = 0;
  return t;
}

describe("AuthBackgroundLogic sign-out", { timeout: 30_000 }, () => {
  it("announces a sign-out in another tab one time", async () => {
    const t = await setupSignedIn();
    t.signOutElsewhere();
    await vi.waitFor(() => expect(t.events).toEqual([signedOut]));
    await t.logic.getCurrentUser();
    await settle();
    expect(t.events).toEqual([signedOut]);
    expect(await t.usedAccounts()).toMatchObject({
      memory: undefined,
      stored: undefined,
    });
  });

  it("announces a sign-out in this tab one time", async () => {
    const t = await setupSignedIn();
    await t.logic.signOut();
    await settle();
    expect(t.events).toEqual([signedOut]);
  });

  it("announces each account of a sign-out and the next sign-in one time", async () => {
    const t = await setupSignedIn();
    t.signOutElsewhere();
    await vi.waitFor(() => expect(t.events).toHaveLength(1));
    await t.signIn(t.second);
    await t.expectAccount(t.second.user.id);
    expect(announcedAccounts(t)).toEqual([null, t.second.user.id]);
  });

  it("does not announce a sign-out when an expired token is renewed", async () => {
    const t = await setupSignedIn();
    t.expireStoredToken();
    expect(await t.authService.getCurrentUser()).toMatchObject({
      uid: t.first.user.id,
    });
    await settle();
    expect(t.events).not.toContainEqual(signedOut);
    expect(await t.usedAccounts()).toMatchObject({ memory: t.first.user.id });
  });

  it("does not announce a sign-out when an expired token cannot be renewed offline", async () => {
    const t = await setupSignedIn();
    t.expireStoredToken();
    t.server.isOffline = true;
    await expect(t.authService.getCurrentUser()).rejects.toThrow();
    await settle();
    expect(t.events).toEqual([]);
    expect(await t.usedAccounts()).toMatchObject({
      session: t.first.user.id,
      memory: t.first.user.id,
      stored: t.first.user.id,
    });
  });

  it.each([
    { order: "after", isReadBefore: true },
    { order: "during", isReadBefore: false },
  ])(
    "does not announce a sign-out at a start offline that hears of the session $order its first read",
    async ({ isReadBefore }) => {
      const t = await setupSignedIn();
      t.expireStoredToken();
      t.server.isOffline = true;
      // The session client tells its listeners of a session that it has not read.
      if (isReadBefore)
        await expect(t.authService.getCurrentUser()).rejects.toThrow();
      await t.logic.cleanup();
      t.logic.events.listen((event) => void t.events.push(event));
      await t.logic.initialize();
      // The open page shows the stored profile.
      expect(
        await t.logic.remoteInterface.readCachedCurrentUserForBoot(),
      ).toMatchObject({ id: t.first.user.id });
      await settle();
      expect(t.events).not.toContainEqual(signedOut);

      t.signOutElsewhere();
      await vi.waitFor(() => expect(t.events).toContainEqual(signedOut));
      expect(await t.usedAccounts()).toMatchObject({
        memory: undefined,
        stored: undefined,
      });
    },
  );
});
