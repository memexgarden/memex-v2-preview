// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { requestMobileOAuth } from "../ui/mobile-oauth-operations";
import { McpAppSessionService } from "./mcp-app-session-service";
import { NativeAuthBridgeService } from "./native-auth-bridge-service";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.name = "";
});

describe("NativeAuthBridgeService", () => {
  /** Starts a provider sign-in that asks the native app of this page. */
  const requestSignIn = (page: object | undefined) =>
    runBoundaryEffect(
      requestMobileOAuth({
        providerId: "google",
        returnUrl: "https://app.example.com/",
        auth: {
          getCurrentAuthUser: async () => null,
          refreshIdToken: vi.fn(),
        },
        nativeAuthBridge: new NativeAuthBridgeService({
          getWindow: () => page as Window | undefined,
        }),
        pendingRequest: { current: null },
        getSignal: () => new AbortController().signal,
      }),
    );

  it("sends the request once the native app added its bridge", async () => {
    const page: { ReactNativeWebView?: { postMessage: () => void } } = {};
    void requestSignIn(page);
    await vi.advanceTimersByTimeAsync(500);
    const postMessage = vi.fn();
    page.ReactNativeWebView = { postMessage };
    await vi.advanceTimersByTimeAsync(500);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('"provider":"google"'),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails the sign-in when the page has no bridge", async () => {
    const failed = expect(requestSignIn(undefined)).rejects.toThrow(
      "Mobile app bridge unavailable",
    );
    await vi.advanceTimersByTimeAsync(60_000);
    await failed;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("McpAppSessionService.confirmAccount", () => {
  const connection = { parentOrigin: "https://parent.example", nonce: "one" };
  const answer = (over: { origin?: string; nonce?: string; userId?: string }) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window.parent,
        origin: over.origin ?? connection.parentOrigin,
        data: {
          type: "MEMEX_MCP_APP_SESSION",
          nonce: over.nonce ?? connection.nonce,
          userId: over.userId ?? "a",
        },
      }),
    );
  const confirm = (userId: string | null) => {
    vi.spyOn(window.parent, "postMessage").mockImplementation(() => undefined);
    const removed = vi.spyOn(window, "removeEventListener");
    const service = new McpAppSessionService({ connection } as never);
    return { result: service.confirmAccount(userId), removed };
  };

  it("takes only the answer of its own parent page", async () => {
    const { result, removed } = confirm("a");
    answer({ origin: "https://other.example", userId: "b" });
    answer({ nonce: "two", userId: "b" });
    answer({});
    await expect(result).resolves.toBeUndefined();
    expect(removed).toHaveBeenCalledWith("message", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["b", null])("refuses the session of account %s", async (userId) => {
    const { result } = confirm(userId);
    const refused = expect(result).rejects.toThrow(
      "Memex app session account mismatch",
    );
    answer({});
    await refused;
  });

  it("stops after 30 seconds without an answer", async () => {
    const { result, removed } = confirm("a");
    const stopped = expect(result).rejects.toThrow(
      "Memex app sign-in timed out",
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await stopped;
    expect(removed).toHaveBeenCalledWith("message", expect.any(Function));
  });
});
