import { describe, expect, it } from "vitest";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  PASSWORD,
  settled,
  setupAuthAccounts,
  type AuthAccounts,
} from "../utils/test-auth-accounts";

const changes = [
  {
    name: "password change",
    path: undefined,
    start: (t: AuthAccounts, userId: string) =>
      t.logic.updatePassword("new-password", { userId }),
  },
  {
    name: "provider link",
    path: "authorize",
    start: (t: AuthAccounts, userId: string) =>
      t.logic.linkOAuthIdentity("twitter", {
        userId,
        skipBrowserRedirect: true,
      }),
  },
  {
    name: "read of the second factor",
    path: "status",
    start: (t: AuthAccounts, userId: string) =>
      t.logic.getTwoFactorStatus({ userId }),
  },
  {
    name: "start of the second factor",
    path: "enable",
    start: (t: AuthAccounts, userId: string) =>
      t.logic.enableTwoFactor({ userId, password: PASSWORD }),
  },
  {
    name: "code of the second factor",
    path: "verify-enrollment",
    start: (t: AuthAccounts, userId: string) =>
      t.logic.verifyTwoFactorEnrollment({ userId, code: "1" }),
  },
  {
    name: "end of the second factor",
    path: "disable",
    start: (t: AuthAccounts, userId: string) =>
      t.logic.disableTwoFactor({ userId, password: PASSWORD }),
  },
];
/** The accounts whose sign-in the auth server changed. */
const changedAccounts = (t: AuthAccounts) =>
  [...t.accountUpdates, ...t.securityRequests].map(
    ({ accountId }) => accountId,
  );

describe("AuthBackgroundLogic account security", { timeout: 30_000 }, () => {
  it.each(changes)(
    "sends a $name with the token of its account",
    async ({ start, path }) => {
      const t = await setupAuthAccounts();
      await t.signIn(t.first);

      await start(t, t.first.user.id);

      expect(changedAccounts(t)).toEqual([t.first.user.id]);
      expect(t.securityRequests[0]?.path).toBe(path);
    },
  );

  it.each(changes)(
    "sends no $name after another account signed in",
    async ({ start }) => {
      const t = await setupAuthAccounts();
      await t.signIn(t.first);
      await t.signIn(t.second);

      const result = await settled(start(t, t.first.user.id));

      expect(result).toBeInstanceOf(AccountChangedError);
      expect(changedAccounts(t)).toEqual([]);
      await t.expectAccount(t.second.user.id);
    },
  );

  it.each(changes)("sends no $name after the sign-out", async ({ start }) => {
    const t = await setupAuthAccounts();
    await t.signIn(t.first);
    await t.logic.signOut();

    const result = await settled(start(t, t.first.user.id));

    expect(result).toBeInstanceOf(Error);
    expect(changedAccounts(t)).toEqual([]);
  });
});
