import { afterEach, expect, it, vi } from "vitest";
import { buildOffscreenOAuthRuntimeSource } from "./offscreen-oauth-runtime";

const RETURN_URL =
  "https://memex.example.com/offscreen-oauth?memex_sign_in=sign-in-1#access_token=access&refresh_token=refresh";

/** Runs the script as the page does, on the return of a sign-in. */
async function returnFromSignIn() {
  const messages: unknown[] = [];
  const pageWindow = {
    location: new URL(RETURN_URL),
    history: { replaceState: () => undefined },
    sessionStorage: {
      getItem: () =>
        JSON.stringify({ id: "sign-in-1", expiresAt: Date.now() + 60_000 }),
      removeItem: () => undefined,
    },
    fetch: async (_url: URL, init: RequestInit) => {
      init.signal?.throwIfAborted();
      return new Response("{}");
    },
    parent: { postMessage: (message: unknown) => messages.push(message) },
  };
  const source = buildOffscreenOAuthRuntimeSource({
    provider: "google",
    scopes: "",
    authOrigin: "https://memex.example.com",
    publishableKey: "key",
    parentOrigins: ["chrome-extension://memex"],
  });
  const AsyncFunction = (async () => undefined)
    .constructor as FunctionConstructor;
  await AsyncFunction("window", source)(pageWindow);
  return messages;
}

afterEach(() => vi.restoreAllMocks());

it("reports a session check that takes too long to the extension", async () => {
  expect(await returnFromSignIn()).toMatchObject([
    { type: "MEMEX_OFFSCREEN_OAUTH_RESULT" },
  ]);

  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));
  expect(await returnFromSignIn()).toMatchObject([
    { type: "MEMEX_OFFSCREEN_OAUTH_ERROR", error: { message: "Too slow" } },
  ]);
  expect(limit).toHaveBeenCalledWith(15_000);
});
