// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MOBILE_OAUTH_RESULT_EVENT_TYPE,
  type MobileOAuthBridgeResult,
} from "@app/common/features/auth/types";
import { deferred } from "./test-auth-form-logic";
import {
  closeAuthPages,
  createAuthPageLogic,
  stubLocationReplace,
} from "./test-auth-page-logic";

vi.mock("@/features/core/utils/api-url", async (importActual) => ({
  ...(await importActual<object>()),
  getClientPublicEndpoints: () => ({
    publicOrigin: "https://app.example.com",
    authUrl: "https://app.example.com/auth",
    providerRuntimeUrl: "https://provider.example.com",
  }),
  getMemexWebRuntimeConfig: () => null,
}));

afterEach(async () => {
  await closeAuthPages();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const answer = (detail: Partial<MobileOAuthBridgeResult>) =>
  window.dispatchEvent(
    new CustomEvent(MOBILE_OAUTH_RESULT_EVENT_TYPE, { detail }),
  );

async function openMobilePage() {
  const page = createAuthPageLogic({ hasNativeOAuth: true });
  await page.logic.initialize();
  const { requestOAuth } = page.logic.getAuthPageProps().mobileOAuthBridge!;
  return {
    ...page,
    requestOAuth,
    /** Starts a sign-in and returns the ID of the message to the native app. */
    async request(provider: "apple" | "google" | "twitter" = "google") {
      const before = page.postMessage.mock.calls.length;
      const result = requestOAuth(provider);
      result.catch(() => {});
      await vi.waitFor(() =>
        expect(page.postMessage).toHaveBeenCalledTimes(before + 1),
      );
      return {
        result,
        requestId: page.nativeMessages().at(-1)!.requestId as string,
      };
    },
  };
}

describe("sign-in through the native app", () => {
  it("sends the request, and links the account of an anonymous user", async () => {
    const page = await openMobilePage();
    await page.request("google");
    expect(page.nativeMessages()[0]).toEqual({
      type: "MEMEX_MOBILE_OAUTH_REQUEST",
      provider: "google",
      requestId: expect.any(String),
      returnUrl: "memex://auth/callback",
      scopes: "openid email profile",
    });
    expect(page.auth.refreshIdToken).not.toHaveBeenCalled();

    page.auth.getCurrentAuthUser.mockResolvedValue({ isAnonymous: true });
    await page.request("apple");
    expect(page.nativeMessages()[1]).toMatchObject({
      provider: "apple",
      linkAccessToken: "access-1",
    });
  });

  it("sends no request of a page that closed and opened again", async () => {
    const page = await openMobilePage();
    const user = deferred<null>();
    page.auth.getCurrentAuthUser.mockReturnValueOnce(user.promise);
    const cancelled = expect(page.requestOAuth("google")).rejects.toThrow(
      "Mobile sign-in was cancelled",
    );
    await page.logic.cleanup();
    await page.logic.initialize();
    user.resolve(null);
    await cancelled;
    expect(page.postMessage).not.toHaveBeenCalled();
  });

  it("refuses a provider that the native app does not support", async () => {
    const page = await openMobilePage();

    await expect(page.requestOAuth("github")).rejects.toThrow(
      "Unsupported mobile OAuth provider: github",
    );
    expect(page.postMessage).not.toHaveBeenCalled();
  });

  it("finishes the request that the answer names, then syncs the session", async () => {
    const page = await openMobilePage();
    const { result, requestId } = await page.request();

    answer({ requestId: "other", session: { accessToken: "x" } as never });
    answer({ requestId, session: { accessToken: "a" } as never });
    answer({ requestId, session: { accessToken: "a" } as never });

    expect(await result).toEqual({ isNewUser: true });
    expect(page.auth.loginWithToken).toHaveBeenCalledExactlyOnceWith({
      accessToken: "a",
    });
    expect(page.nativeMessages()[1]).toMatchObject({
      session: { accessToken: "access-1" },
    });
  });

  it("accepts a session without a request ID only for the same provider", async () => {
    const page = await openMobilePage();
    const { result } = await page.request("google");
    const session = { accessToken: "a" } as never;

    answer({ requestId: "", provider: "apple", session });
    answer({ requestId: "", provider: "google" });
    await settle();
    expect(page.auth.loginWithToken).not.toHaveBeenCalled();

    answer({ requestId: "", provider: "google", session });
    expect(await result).toEqual({ isNewUser: true });
  });

  it("fails the request with the error of the native app", async () => {
    const page = await openMobilePage();
    const { result, requestId } = await page.request();

    answer({ requestId, error: "User cancelled" });

    await expect(result).rejects.toThrow("User cancelled");
  });

  it("fails the request when the native app does not take the message", async () => {
    const page = await openMobilePage();
    page.postMessage.mockRejectedValueOnce("No bridge");

    await expect(page.requestOAuth("google")).rejects.toThrow("No bridge");
    // The failed request is gone: a late answer finds no request.
    answer({ requestId: "", provider: "google", session: {} as never });
    await settle();
    expect(page.auth.loginWithToken).not.toHaveBeenCalled();
  });

  it("cancels the previous request, and the last one with the page", async () => {
    const page = await openMobilePage();
    const first = await page.request();
    const second = await page.request();
    await expect(first.result).rejects.toThrow("OAuth request cancelled");

    await page.logic.cleanup();
    await expect(second.result).rejects.toThrow(
      "Mobile OAuth request cancelled",
    );
    answer({ requestId: second.requestId, session: {} as never });
    await settle();
    expect(page.auth.loginWithToken).not.toHaveBeenCalled();
  });

  it.each(["getCurrentAuthUser", "refreshIdToken"] as const)(
    "sends no request when the page closes during %s",
    async (step) => {
      const page = await openMobilePage();
      page.auth.getCurrentAuthUser.mockResolvedValue({ isAnonymous: true });
      const pending = deferred<never>();
      page.auth[step].mockReturnValueOnce(pending.promise);
      const result = page.requestOAuth("google");
      result.catch(() => {});
      await vi.waitFor(() => expect(page.auth[step]).toHaveBeenCalled());

      await page.logic.cleanup();
      pending.resolve({ isAnonymous: true } as never);

      await expect(result).rejects.toThrow("Mobile sign-in was cancelled");
      expect(page.postMessage).not.toHaveBeenCalled();
      expect(page.auth.refreshIdToken).toHaveBeenCalledTimes(
        step === "refreshIdToken" ? 1 : 0,
      );
    },
  );

  it("does not listen outside the native app", async () => {
    const page = createAuthPageLogic();
    await page.logic.initialize();

    answer({ requestId: "", resumed: true, session: {} as never });
    await settle();

    expect(page.auth.loginWithToken).not.toHaveBeenCalled();
  });
});

describe("sign-in that the native app resumes", () => {
  const RESUME_URL = "/?resumeNativeOAuth=1&mode=login";
  const session = { accessToken: "a" } as never;

  it("asks the native app for the result, then completes the page", async () => {
    window.history.replaceState(null, "", RESUME_URL);
    const page = await openMobilePage();
    expect(page.nativeMessages()).toEqual([
      { type: "MEMEX_MOBILE_OAUTH_RESUME" },
    ]);

    answer({ requestId: "", resumed: true, session });
    await vi.waitFor(() =>
      expect(page.onSuccess).toHaveBeenCalledExactlyOnceWith({
        isNewUser: true,
      }),
    );

    expect(window.location.search).toBe("?mode=login");
    expect(page.nativeMessages()[1]).toMatchObject({
      session: { accessToken: "access-1" },
    });
    answer({ requestId: "", resumed: true, session });
    await settle();
    expect(page.auth.loginWithToken).toHaveBeenCalledOnce();
  });

  it("reloads the page with an error for a second factor", async () => {
    window.history.replaceState(null, "", RESUME_URL);
    const replace = stubLocationReplace();
    const page = await openMobilePage();

    answer({ requestId: "", resumed: true, challenge: {} as never });

    expect(replace).toHaveBeenCalledExactlyOnceWith(
      "https://app.example.com/?mode=login&error_description=Two-factor+verification+is+required+to+sign+in+to+this+account.",
    );
    expect(page.auth.loginWithToken).not.toHaveBeenCalled();
  });

  it.each(["message", "result"] as const)(
    "reports a failed %s and reloads the page with an error",
    async (step) => {
      window.history.replaceState(null, "", RESUME_URL);
      const replace = stubLocationReplace();
      const page = createAuthPageLogic({ hasNativeOAuth: true });
      if (step === "message") {
        page.postMessage.mockRejectedValueOnce(new Error("Lost"));
      } else page.auth.loginWithToken.mockRejectedValueOnce(new Error("Lost"));
      await page.logic.initialize();
      if (step === "result") {
        answer({ requestId: "", resumed: true, session });
      }

      await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
      expect(replace).toHaveBeenCalledWith(
        "https://app.example.com/?mode=login&error_description=Sign-in+could+not+be+completed.+Please+sign+in+again.",
      );
      expect(page.captureError).toHaveBeenCalledExactlyOnceWith({
        type: "captureError",
        error: new Error("Lost"),
        options: { context: "Resume mobile sign-in", errorClass: "yellow" },
      });
    },
  );

  it.each([
    ["loginWithToken", 1],
    ["refreshIdToken", 2],
  ] as const)(
    "does not complete a page that closed during %s",
    async (step, messages) => {
      window.history.replaceState(null, "", RESUME_URL);
      const page = await openMobilePage();
      const pending = deferred<never>();
      page.auth[step].mockReturnValueOnce(pending.promise);
      answer({ requestId: "", resumed: true, session });
      await vi.waitFor(() => expect(page.auth[step]).toHaveBeenCalled());

      await page.logic.cleanup();
      pending.resolve({ isNewUser: false } as never);
      await settle();

      expect(page.onSuccess).not.toHaveBeenCalled();
      expect(page.postMessage).toHaveBeenCalledTimes(messages);
    },
  );
});
