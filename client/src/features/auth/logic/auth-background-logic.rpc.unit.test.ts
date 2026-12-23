import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthBackgroundRemoteInterface } from "./types";
import {
  createAuthBackground,
  newAuthUser,
  session,
  userDoc,
  type AuthBackgroundTestOptions,
} from "../utils/test-auth-background";
import { requestFromTab } from "../utils/test-auth-rpc";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const newUser = newAuthUser("a");
const redirects = (trace: string[]) =>
  trace.filter((entry) => entry.startsWith("tabs.update"));

type Call = {
  method: Exclude<keyof AuthBackgroundRemoteInterface, "events">;
  args?: unknown[];
  signedIn?: boolean;
  /** The profile reads that miss before the new profile is there. */
  missingProfileReads?: number;
  providerId?: string;
  options?: AuthBackgroundTestOptions;
};
const secondFactor = [{ challenge: "c", code: "1", method: "totp" }];
const calls: Call[] = [
  { method: "authWithEmailAndPassword", args: ["a", "pw", "signup"] },
  { method: "signInWithPasswordOrChallenge", args: ["a", "pw"] },
  { method: "signInWithSecondFactor", args: secondFactor },
  {
    method: "signInWithSecondFactor",
    args: secondFactor,
    providerId: "google",
    missingProfileReads: 2,
  },
  {
    method: "completeOAuthFromCallbackUrl",
    args: ["https://callback"],
    providerId: "google",
    missingProfileReads: 2,
  },
  { method: "getCurrentUser", signedIn: true, missingProfileReads: 2 },
  { method: "refreshCurrentUser", signedIn: true, missingProfileReads: 4 },
  {
    method: "hydrateCurrentUserProfile",
    signedIn: true,
    missingProfileReads: 2,
  },
  { method: "ensureAnonymousUser", signedIn: true, missingProfileReads: 2 },
  { method: "ensureLandingDemoUser", signedIn: true, missingProfileReads: 2 },
  {
    method: "ensureAnonymousUserForSharedInvite",
    args: [{ key: "key" }],
    signedIn: true,
    missingProfileReads: 2,
  },
];

describe("AuthBackgroundLogic over RPC with a calling tab", () => {
  it.each(calls)(
    "$method $providerId sends the calling tab of a new account to its start page",
    async (call) => {
      const t = createAuthBackground({
        users: [userDoc("a")],
        signedInAs: call.signedIn ? newUser : null,
      });
      t.server.signInAs = newUser;
      t.server.completedProviderId = call.providerId ?? null;
      t.server.missingProfileReads = call.missingProfileReads ?? 0;
      t.server.functionResults["initialize-user"] = {
        ok: true,
        sharedInvite: {},
      };
      const reply = requestFromTab(t.logic, 42)(call.method, call.args);
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await reply).error).toBeUndefined();
      expect(redirects(t.trace)).toEqual([
        'tabs.update 42 {"url":"http://127.0.0.1:54321/get-started"}',
      ]);

      // The tab belongs to that call only.
      t.takeTrace();
      await t.logic.authWithEmailAndPassword("a", "pw", "signup");
      expect(redirects(t.trace)).toEqual([]);
    },
  );

  it("keeps the calling tabs of two calls apart", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.signInAs = newUser;
    const args = ["a", "pw", "signup"];
    await Promise.all([
      requestFromTab(t.logic, 7)("authWithEmailAndPassword", args),
      requestFromTab(t.logic, 8)("authWithEmailAndPassword", args),
    ]);
    expect(redirects(t.trace).map((entry) => entry.split(" ")[1])).toEqual([
      "7",
      "8",
    ]);
  });

  it("logs a tab that cannot open the start page, and signs in", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.signInAs = newUser;
    t.failures.set("tabs.update", new Error("closed"));
    const reply = await requestFromTab(t.logic, 42)(
      "authWithEmailAndPassword",
      ["a", "pw", "signup"],
    );
    expect(reply.result).toMatchObject({ id: "a", isNewUser: true });
    expect(t.trace).toContain("log.error Failed to redirect to tutorial");
  });

  it.each(["requestOAuth", "linkOAuthIdentity"] as const)(
    "%s signs in for the calling tab",
    async (method) => {
      const t = createAuthBackground({ users: [userDoc("a")] });
      await t.logic.initialize();
      const reply = requestFromTab(t.logic, 42)(method, ["google"]);
      await vi.advanceTimersByTimeAsync(0);
      expect(t.logic.state.pendingOAuthTabId).toBe(42);
      t.server.signInAs = newUser;
      t.runtimeMessages.send({
        type: "MEMEX_OFFSCREEN_AUTH_RESULT",
        provider: "google",
        credential: session(),
      });
      expect((await reply).result).toEqual({ isNewUser: true });
      expect(redirects(t.trace)).toHaveLength(1);
    },
  );
});
