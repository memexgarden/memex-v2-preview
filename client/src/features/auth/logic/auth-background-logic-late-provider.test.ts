import type { Session } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  holdProfileRead,
  setupAuthAccounts,
  tokensOf,
  type AuthAccounts,
} from "../utils/test-auth-accounts";
import { settle } from "../utils/test-auth-background";
import { requestFromTab } from "../utils/test-auth-rpc";

// The first test starts the database.
const TIMEOUT = { timeout: 30_000 };

const resultOf = (account: Session, provider: "google" | "github") =>
  ({
    type: "MEMEX_OFFSCREEN_AUTH_RESULT",
    provider,
    credential: tokensOf(account),
  }) as const;
const signedOut = { session: undefined, memory: undefined, stored: undefined };
/** The answers that pages got outside the reply of their own request. */
const pagesTold = (t: AuthAccounts) =>
  t.outside.trace.filter((line) => /^(options|tabs)\./.test(line));

/** Two accounts, and a provider sign-in that tab 42 asked for. */
async function requestFromTab42() {
  const t = await setupAuthAccounts({ provider: "google" });
  const request = requestFromTab(t.logic, 42);
  const reply = request("requestOAuth", ["google"]);
  await settle();
  return { t, request, reply };
}

/** The first account signed in, and its profile did not arrive yet. */
async function signInWithHeldProfile() {
  const { t, ...tab } = await requestFromTab42();
  const profile = holdProfileRead(t);
  t.outside.sendOAuthResult(resultOf(t.first, "google"));
  await profile.reached;
  return { t, ...tab, release: profile.release };
}

describe("AuthBackgroundLogic provider sign-ins that end late", TIMEOUT, () => {
  it("does not answer a newer request with an older sign-in", async () => {
    const { t, request, reply, release } = await signInWithHeldProfile();
    const newer = request("requestOAuth", ["github"]);
    expect(await reply).toMatchObject({
      error: { message: "OAuth request cancelled" },
    });
    release();
    await settle();
    expect(pagesTold(t)).toEqual([]);
    expect(t.logic.state.pendingOAuthProvider).toBe("github");

    t.outside.sendOAuthResult(resultOf(t.second, "github"));
    expect(await newer).toMatchObject({ result: { isNewUser: false } });
    expect(pagesTold(t)).toHaveLength(1);
    await t.expectAccount(t.second.user.id);
  });

  it("tells no page of a sign-in when another account signs in first", async () => {
    const { t, reply, release } = await signInWithHeldProfile();
    await t.signIn(t.second);
    release();
    expect(await reply).toMatchObject({
      error: {
        message:
          "Your account changed. Check which account is signed in, then try again.",
      },
    });
    expect(pagesTold(t)).toEqual([]);
    await t.expectAccount(t.second.user.id);
  });

  it("tells no page of a sign-in when the user signs out first", async () => {
    const { t, reply, release } = await signInWithHeldProfile();
    await t.logic.signOut();
    release();
    expect(await reply).toMatchObject({
      error: {
        message:
          "Your account changed. Check which account is signed in, then try again.",
      },
    });
    await settle();
    expect(pagesTold(t)).toEqual([]);
    expect(await t.usedAccounts()).toMatchObject(signedOut);
  });
});

describe("AuthBackgroundLogic with a slow offscreen page", TIMEOUT, () => {
  it("keeps an answer that comes before the page confirms its start", async () => {
    const t = await setupAuthAccounts({ provider: "google" });
    const confirmStart = t.outside.hold("runtime.send");
    const reply = requestFromTab(t.logic, 42)("requestOAuth", ["google"]);
    await settle();
    t.outside.sendOAuthResult(resultOf(t.first, "google"));
    await t.expectAccount(t.first.user.id);
    confirmStart();
    expect(await reply).toMatchObject({ result: { isNewUser: false } });
  });

  it("keeps the newer request when the start of the older one fails", async () => {
    const t = await setupAuthAccounts({ provider: "google" });
    const request = requestFromTab(t.logic, 42);
    const failOlder = t.outside.hold("offscreen.ensure");
    const older = request("requestOAuth", ["google"]);
    await settle();
    const startNewer = t.outside.hold("offscreen.ensure");
    const newer = request("requestOAuth", ["github"]);
    await settle();
    t.outside.failures.set("offscreen.ensure", new Error("no page"));
    failOlder();
    expect(await older).toHaveProperty("error");
    await settle();
    t.outside.failures.clear();
    startNewer();
    await settle();
    expect(t.logic.state).toMatchObject({
      pendingOAuthTabId: 42,
      pendingOAuthProvider: "github",
    });
    t.outside.sendOAuthResult(resultOf(t.first, "github"));
    expect(await newer).toMatchObject({ result: { isNewUser: false } });
    await t.expectAccount(t.first.user.id);
  });

  it("does not start the page of an older request after that of a newer one", async () => {
    const t = await setupAuthAccounts({ provider: "google" });
    const request = requestFromTab(t.logic, 42);
    const openOlder = t.outside.hold("offscreen.ensure");
    const older = request("requestOAuth", ["google"]);
    await settle();
    const openNewer = t.outside.hold("offscreen.ensure");
    const newer = request("requestOAuth", ["google"]);
    await settle();
    openNewer();
    await settle();
    openOlder();
    expect(await older).toMatchObject({
      error: { message: "OAuth request cancelled" },
    });
    await settle();
    const starts = t.outside.trace.filter((line) =>
      line.startsWith("runtime.send"),
    );
    expect(starts).toHaveLength(1);
    t.outside.sendOAuthResult(resultOf(t.second, "google"));
    expect(await newer).toMatchObject({ result: { isNewUser: false } });
    await t.expectAccount(t.second.user.id);
  });

  it("reports an error that its tab cannot take", async () => {
    const { t, reply } = await requestFromTab42();
    t.outside.failures.set("options.oauthError", new Error("no tab"));
    t.outside.sendOAuthResult({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "google",
      error: { message: "closed" },
    });
    expect(await reply).toHaveProperty("error");
    await settle();
    expect(t.outside.trace).toContain(
      "log.error Failed to send an OAuth error to its tab",
    );
  });
});
