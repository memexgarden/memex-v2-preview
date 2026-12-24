// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  it("sends the message once the native app added its bridge", async () => {
    const page: { ReactNativeWebView?: { postMessage: () => void } } = {};
    const bridge = new NativeAuthBridgeService({
      getWindow: () => page as unknown as Window,
    });
    const sent = bridge.postMessage("message");
    await vi.advanceTimersByTimeAsync(500);
    const postMessage = vi.fn();
    page.ReactNativeWebView = { postMessage };
    await vi.advanceTimersByTimeAsync(500);
    await sent;
    expect(postMessage).toHaveBeenCalledExactlyOnceWith("message");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails when the page has no bridge", async () => {
    const bridge = new NativeAuthBridgeService({ getWindow: () => undefined });
    const failed = expect(bridge.postMessage("message")).rejects.toThrow(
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
