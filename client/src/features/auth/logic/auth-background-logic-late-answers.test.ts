import type { Session } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  ORIGIN,
  PASSWORD,
  settled,
  setupAuthAccounts,
  type AuthAccounts,
} from "../utils/test-auth-accounts";
import { session, settle } from "../utils/test-auth-background";

// The first test starts the database.
const TIMEOUT = { timeout: 30_000 };
const tokensOf = (account: Session) =>
  session({
    accessToken: account.access_token,
    refreshToken: account.refresh_token,
  });
const signedOut = { session: undefined, memory: undefined, stored: undefined };
/** Work that waits for the older request cannot end before its answer. */
const giveTime = (work: Promise<unknown>) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, 500))]);

const otherSignIns = [
  {
    name: "token sign-in",
    start: (t: AuthAccounts) => t.logic.loginWithToken(tokensOf(t.first)),
  },
  {
    name: "provider callback",
    start: (t: AuthAccounts) => {
      const fragment = new URLSearchParams({
        access_token: t.first.access_token,
        refresh_token: t.first.refresh_token,
        expires_in: "3600",
        token_type: "bearer",
      });
      return t.logic.completeOAuthFromCallbackUrl(`${ORIGIN}/auth#${fragment}`);
    },
  },
  {
    name: "second factor",
    start: (t: AuthAccounts) =>
      t.logic.signInWithSecondFactor({
        challenge: "challenge",
        code: "code",
        method: "totp",
      }),
  },
  {
    name: "password with a possible second factor",
    start: (t: AuthAccounts) =>
      t.logic.signInWithPasswordOrChallenge(t.first.user.email!, PASSWORD),
  },
];

describe("AuthBackgroundLogic with a sign-in that ends late", TIMEOUT, () => {
  it.each(otherSignIns)(
    "keeps the newest account when a $name ends late",
    async ({ start }) => {
      const t = await setupAuthAccounts({ provider: "google" });
      const gate = t.holdNext("initialize");
      const older = settled(start(t));
      await gate.reached;
      await t.signIn(t.second);
      gate.release();
      const result = await older;
      await t.expectAccount(t.second.user.id);
      expect(result).toBeInstanceOf(AccountChangedError);
    },
  );

  it.each(otherSignIns)(
    "stays signed out when a $name ends after the sign-out",
    async ({ start }) => {
      const t = await setupAuthAccounts({ provider: "google" });
      const gate = t.holdNext("initialize");
      const signIn = settled(start(t));
      await gate.reached;
      await t.logic.signOut();
      gate.release();
      const result = await signIn;
      await settle();
      expect(await t.usedAccounts()).toMatchObject(signedOut);
      expect(result).toBeInstanceOf(AccountChangedError);
    },
  );
});

describe("AuthBackgroundLogic with a late session answer", TIMEOUT, () => {
  const lateSessions = [
    { ...otherSignIns[2], held: "sign-in", isSignedIn: false },
    { ...otherSignIns[3], held: "sign-in", isSignedIn: false },
    {
      name: "start of the two-factor protection",
      start: (t: AuthAccounts) => t.logic.verifyTwoFactorEnrollment("code"),
      held: "factor-change",
      isSignedIn: true,
    },
    {
      name: "end of the two-factor protection",
      start: (t: AuthAccounts) => t.logic.disableTwoFactor(PASSWORD),
      held: "factor-change",
      isSignedIn: true,
    },
  ] as const;

  it.each(lateSessions)(
    "keeps the newest session after the answer to a $name",
    async ({ start, held, isSignedIn }) => {
      const t = await setupAuthAccounts();
      if (isSignedIn) await t.signIn(t.first);
      const gate = t.holdNext(held);
      const older = settled(start(t));
      await gate.reached;
      const newest = t.signIn(t.second);
      await giveTime(newest);
      gate.release();
      await older;
      await newest;
      await t.expectAccount(t.second.user.id);
    },
  );

  it.each(lateSessions)(
    "stays signed out after the answer to a $name",
    async ({ start, held, isSignedIn }) => {
      const t = await setupAuthAccounts();
      if (isSignedIn) await t.signIn(t.first);
      const gate = t.holdNext(held);
      const older = settled(start(t));
      await gate.reached;
      const signOut = t.logic.signOut();
      await giveTime(signOut);
      gate.release();
      await older;
      await signOut;
      await settle();
      expect(await t.usedAccounts()).toMatchObject(signedOut);
    },
  );
});

describe("AuthBackgroundLogic with a late sign-in link", TIMEOUT, () => {
  /** The extension's start waits for the session of the first account. */
  const startWithLink = async () => {
    const t = await setupAuthAccounts({
      hasLink: true,
      isStarted: false,
      outside: { sessionLink: true },
    });
    const gate = t.holdNext("link-session");
    await t.logic.initialize();
    await gate.reached;
    return { t, gate };
  };

  it("keeps the account that signs in during the request", async () => {
    const { t, gate } = await startWithLink();
    await t.signIn(t.second);
    gate.release();
    await t.logic.waitForSync();
    await t.expectAccount(t.second.user.id);
  });

  it("stays signed out when the user signs in and out during the request", async () => {
    const { t, gate } = await startWithLink();
    await t.signIn(t.second);
    await t.logic.signOut();
    gate.release();
    await t.logic.waitForSync();
    await settle();
    expect(await t.usedAccounts()).toMatchObject(signedOut);
  });
});
