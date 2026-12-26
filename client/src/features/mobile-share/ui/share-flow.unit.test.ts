// @vitest-environment happy-dom
import { Cause, Effect, Exit } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { MOBILE_SHARE_RESULT_EVENT_TYPE } from "./mobile-share-bridge";
import { requestShareFlow } from "./share-flow";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function nativeShare() {
  const posted = Promise.withResolvers<void>();
  const postMessage = vi.fn((_message: string) => posted.resolve());
  vi.stubGlobal("ReactNativeWebView", { postMessage });
  vi.stubGlobal("__memexHostEnvironment", {
    presentation: "touch",
    deviceType: "phone",
    capabilities: {
      nativeShell: true,
      nativeOAuth: false,
      nativePurchases: false,
      nativeRestorePurchases: false,
      nativeShare: true,
      nativeBrowser: false,
    },
  });
  const target: EventTarget = window;
  const add = vi.spyOn(target, "addEventListener");
  const remove = vi.spyOn(target, "removeEventListener");
  const request = {
    source: "mobile-search-result-menu",
    requestId: crypto.randomUUID(),
    url: window.location.href,
  };
  function expectReleased() {
    const listener = add.mock.calls.find(
      ([name]) => name === MOBILE_SHARE_RESULT_EVENT_TYPE,
    )?.[1];
    expect(listener).toBeDefined();
    expect(remove).toHaveBeenCalledWith(
      MOBILE_SHARE_RESULT_EVENT_TYPE,
      listener,
    );
  }
  return { request, postMessage, posted: posted.promise, expectReleased };
}

it("releases a pending share when its owner aborts without a bridge reply", async () => {
  const { request, posted, expectReleased } = nativeShare();
  const owner = new AbortController();
  const pending = Effect.runPromiseExit(requestShareFlow(request), {
    signal: owner.signal,
  });
  await posted;
  owner.abort();
  const exit = await pending;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expectReleased();
});

it.each(["shared", "dismissed", "error"] as const)(
  "returns the matching %s reply and releases the listener",
  async (status) => {
    const { request, posted, expectReleased } = nativeShare();
    const pending = Effect.runPromise(requestShareFlow(request));
    await posted;
    const detail = {
      requestId: request.requestId,
      source: request.source,
      status,
      ...(status === "error" && { error: new DOMException().name }),
    };
    window.dispatchEvent(
      new CustomEvent(MOBILE_SHARE_RESULT_EVENT_TYPE, {
        detail: { ...detail, requestId: crypto.randomUUID() },
      }),
    );
    window.dispatchEvent(
      new CustomEvent(MOBILE_SHARE_RESULT_EVENT_TYPE, { detail }),
    );
    expect(await pending).toEqual(detail);
    expectReleased();
  },
);

it("ends the native wait when the chat closes during a copy", async () => {
  const { request, posted, expectReleased } = nativeShare();
  const owner = new AbortController();
  const pending = Effect.runPromise(
    requestShareFlow({ ...request, signal: owner.signal }),
  );
  await posted;
  owner.abort();
  expect(await pending).toMatchObject({
    requestId: request.requestId,
    status: "dismissed",
  });
  expectReleased();
});

it("releases the listener when the WebView rejects the post", async () => {
  const { request, postMessage, expectReleased } = nativeShare();
  const failure = new DOMException("Mobile app bridge unavailable");
  postMessage.mockImplementation(() => {
    throw failure;
  });
  expect(await Effect.runPromise(requestShareFlow(request))).toEqual({
    requestId: request.requestId,
    source: request.source,
    status: "error",
    error: failure.message,
  });
  expectReleased();
});
