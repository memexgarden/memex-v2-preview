import { describe, expect, it, vi } from "vitest";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  holdProfileRead,
  ORIGIN,
  PASSWORD,
  settled,
  setupAuthAccounts,
  tokensOf,
  type AuthAccounts,
} from "../utils/test-auth-accounts";
import { settle } from "../utils/test-auth-background";

// The first test starts the database.
const TIMEOUT = { timeout: 30_000 };
const FAILED_STORE =
  "log.error Failed to store the current user on this device";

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
      start: (t: AuthAccounts) =>
        t.logic.verifyTwoFactorEnrollment({
          userId: t.first.user.id,
          code: "1",
        }),
      held: "factor-change",
      isSignedIn: true,
    },
    {
      name: "end of the two-factor protection",
      start: (t: AuthAccounts) =>
        t.logic.disableTwoFactor({
          userId: t.first.user.id,
          password: PASSWORD,
        }),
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

  it("removes a link that the server records after the sign-out", async () => {
    const t = await setupAuthAccounts({ outside: { sessionLink: true } });
    const gate = t.holdNext("link");
    await t.signIn(t.first);
    await gate.reached;
    await t.logic.signOut();
    gate.release();
    await vi.waitFor(() => expect(t.logic.state.syncState).not.toBe("running"));
    await settle();
    expect(t.server.hasLink).toBe(false);
    expect(await t.usedAccounts()).toMatchObject(signedOut);
  });
});

describe("AuthBackgroundLogic onboarding tabs", TIMEOUT, () => {
  it("does not move the tabs of an account that left", async () => {
    const t = await setupAuthAccounts({
      outside: {
        sessionLink: true,
        tabs: [
          { id: 1, windowId: 1, url: `${ORIGIN}/auth?extensionOnboarding=1` },
        ],
      },
    });
    await t.switchTo(t.first);
    await t.storage.user.updateUser(t.first.user.id, {
      onboardingPath: {
        ...createInitialOnboardingPath(),
        progress: { questionnaire: "2026-01-01" },
      },
    });
    const link = t.holdNext("link");
    await t.signIn(t.first);
    await link.reached;
    await settle();
    const progress = t.holdProfileRow("user_profiles");
    link.release();
    expect((await progress.reached).method).toBe("PATCH");
    await t.signIn(t.second);
    progress.release();
    await vi.waitFor(() => expect(t.logic.state.syncState).toBe("success"));
    await t.expectAccount(t.second.user.id);
    // The one move is that of the second account, which starts its onboarding.
    const moves = () =>
      t.outside.trace.filter((line) => line.startsWith("tabs.update"));
    await vi.waitFor(() => expect(moves()).not.toEqual([]));
    expect(moves()).toEqual([
      `tabs.update 1 {"url":"${ORIGIN}/get-started?extensionOnboarding=1"}`,
    ]);
  });
});

describe("AuthBackgroundLogic landing demo", TIMEOUT, () => {
  it("does not replace an account that signs in during the demo request", async () => {
    const t = await setupAuthAccounts();
    t.outside.server.functionResults["create-landing-demo-session"] = {
      session: tokensOf(t.first),
    };
    const request = "function.create-landing-demo-session";
    const release = t.outside.hold(request);
    const demo = settled(t.logic.ensureLandingDemoUser());
    await vi.waitFor(() => expect(t.outside.trace.join()).toContain(request));
    await t.signIn(t.second);
    release();
    const result = await demo;
    await t.expectAccount(t.second.user.id);
    expect(result).toBeInstanceOf(AccountChangedError);
  });

  it("does not continue the onboarding of an account that left", async () => {
    const t = await setupAuthAccounts();
    await t.signIn(t.first);
    await settle();
    const gate = holdProfileRead(t);
    const conversion = settled(
      t.logic.startLandingDemoConversionOnboarding({
        expectedUserId: t.first.user.id,
      }),
    );
    await gate.reached;
    await t.signIn(t.second);
    gate.release();
    const result = await conversion;
    await t.expectAccount(t.second.user.id);
    expect(result).toBeInstanceOf(AccountChangedError);
  });
});

describe("AuthBackgroundLogic Featurebase mark", TIMEOUT, () => {
  it("does not announce an account that left", async () => {
    const t = await setupAuthAccounts();
    await t.signIn(t.first);
    await settle();
    const gate = t.holdProfileRow("memex_get_page_user_profile");
    const mark = t.logic.markCurrentUserFeaturebaseSignedUp();
    await gate.reached;
    await t.signIn(t.second);
    gate.release();
    await expect(mark).resolves.toBeNull();
    await t.expectAccount(t.second.user.id);
  });

  it("reports a failed store and keeps the mark", async () => {
    const t = await setupAuthAccounts();
    await t.signIn(t.first);
    await settle();
    vi.spyOn(t.pageStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The storage is full.", "QuotaExceededError");
    });
    const user = await t.logic.markCurrentUserFeaturebaseSignedUp();
    expect(user).toMatchObject({ id: t.first.user.id });
    expect(t.outside.trace).toContain(FAILED_STORE);
  });
});

describe("AuthBackgroundLogic with a sign-out in another tab", TIMEOUT, () => {
  it("reports a profile that it cannot remove from this device", async () => {
    const t = await setupAuthAccounts();
    await t.signIn(t.first);
    await settle();
    vi.spyOn(t.pageStorage, "removeItem").mockImplementation(() => {
      throw new DOMException("The storage is closed.", "InvalidStateError");
    });
    t.signOutElsewhere();
    await vi.waitFor(() => expect(t.outside.trace).toContain(FAILED_STORE));
  });
});
