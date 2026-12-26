import { describe, expect, it, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  holdProfileRead,
  PASSWORD,
  settled,
  setupAuthAccounts,
  type AuthAccounts,
} from "../utils/test-auth-accounts";
import { settle } from "../utils/test-auth-background";
import { requestFromTab } from "../utils/test-auth-rpc";

// The first test starts the database.
const TIMEOUT = { timeout: 30_000 };

describe(
  "AuthBackgroundLogic with two sign-ins at the same time",
  TIMEOUT,
  () => {
    it("signs in with the session, the profile and the event of one account", async () => {
      const t = await setupAuthAccounts();
      const user = await t.signIn(t.first);
      expect(user).toMatchObject({ id: t.first.user.id, isNewUser: false });
      await t.expectAccount(t.first.user.id);
    });

    it.each([
      {
        wait: "the initialization of its account",
        hold: (t: AuthAccounts) => t.holdNext("initialize"),
      },
      { wait: "the read of its profile", hold: holdProfileRead },
      {
        wait: "the store of its profile",
        hold: (t: AuthAccounts) => t.holdProfileStore(),
      },
    ])(
      "keeps the newest account when the older sign-in waits for $wait",
      async ({ hold }) => {
        const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts({ isNewAccount: true });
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
        start: (t: AuthAccounts) => t.logic.ensureAnonymousUser(),
      },
      {
        name: "shared invite",
        start: (t: AuthAccounts) =>
          t.logic.ensureAnonymousUserForSharedInvite({ key: "key" }),
      },
    ])("keeps the newest account when a $name ends late", async ({ start }) => {
      const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts();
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
        const t = await setupAuthAccounts();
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

    it("keeps an account that signs in while the sign-out removes the link", async () => {
      const t = await setupAuthAccounts({ outside: { sessionLink: true } });
      await t.signIn(t.first);
      await settle();
      const unlink = t.holdNext("unlink");
      const signOut = t.logic.signOut();
      await unlink.reached;
      await t.signIn(t.second);
      unlink.release();
      await signOut;
      await t.expectAccount(t.second.user.id);
    });

    it("signs in again after the sign-out", async () => {
      const t = await setupAuthAccounts();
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
      const t = await setupAuthAccounts();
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
        const t = await setupAuthAccounts();
        await t.signIn(t.first);
        await settle();
        const store = t.holdProfileStore();
        const update = t.logic.setCurrentUserEntitlements(
          t.first.user.id,
          entitlements,
        );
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

    it("does not give late entitlements to the account that signed in since", async () => {
      const t = await setupAuthAccounts();
      await t.signIn(t.first);
      await t.signIn(t.second);
      await settle();
      const before = await t.logic.getCachedCurrentUser();
      const events = t.events.length;

      await t.logic.setCurrentUserEntitlements(t.first.user.id, entitlements);

      expect(before?.id).toBe(t.second.user.id);
      expect(await t.logic.getCachedCurrentUser()).toEqual(before);
      expect(t.events.slice(events)).toEqual([]);
    });

    it("keeps the profile of an account that signs in during a deletion", async () => {
      const t = await setupAuthAccounts();
      await t.signIn(t.first);
      const release = t.outside.hold("function.delete-user-account");
      const deletion = t.logic.deleteAccount({
        userId: t.first.user.id,
      });
      await vi.waitFor(() =>
        expect(t.outside.trace.join()).toContain(
          "function.delete-user-account",
        ),
      );
      await t.signIn(t.second);
      release();
      await deletion;
      await t.expectAccount(t.second.user.id);
    });

    it("does not delete the account that signed in before the deletion", async () => {
      const t = await setupAuthAccounts();
      await t.signIn(t.second);
      await expect(
        t.logic.deleteAccount({ userId: t.first.user.id }),
      ).rejects.toBeInstanceOf(AccountChangedError);
      expect(t.outside.trace.join()).not.toContain("delete-user-account");
      await t.expectAccount(t.second.user.id);
    });
  },
);
