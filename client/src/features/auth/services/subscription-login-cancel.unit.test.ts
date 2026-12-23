// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatgptLoginService } from "./chatgpt-login-service";
import { ClaudeLoginService } from "./claude-login-service";
import { GrokLoginService } from "./grok-login-service";

const TOKEN = "a".repeat(43);
const REDIRECT = "#signed-in";
const PROVIDERS = [
  { provider: "chatgpt", Service: ChatgptLoginService },
  { provider: "claude", Service: ClaudeLoginService },
  { provider: "grok", Service: GrokLoginService },
];

const requests: {
  action: string | null;
  signal: AbortSignal;
  respond: (data: unknown) => void;
}[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const response = Promise.withResolvers<Response>();
    const signal = init.signal!;
    signal.addEventListener("abort", () => response.reject(signal.reason));
    requests.push({
      action: (init.body as URLSearchParams | undefined)?.get("action") ?? null,
      signal,
      respond: (data) => response.resolve(Response.json(data)),
    });
    return response.promise;
  });
});

afterEach(() => {
  requests.length = 0;
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const started = () => vi.waitFor(() => expect(requests).toHaveLength(1));

describe.each(PROVIDERS)("$provider login", ({ provider, Service }) => {
  const createLogin = () => {
    const login = new Service({ origin: "https://memex.example.com" });
    login.resume(`#${provider}_login=${TOKEN}&${provider}_secret=${TOKEN}`);
    return login;
  };

  it("stops a status read when the page closes", async () => {
    const page = new AbortController();
    const status = Effect.runPromise(createLogin().getStatus(), {
      signal: page.signal,
    });
    await started();
    const rejected = expect(status).rejects.toThrow();
    page.abort();
    await vi.waitFor(() => expect(requests[0].signal.aborted).toBe(true));
    await rejected;
  });

  it("stops a status read on cancel and still sends the cancel", async () => {
    const login = createLogin();
    const status = Effect.runPromise(login.getStatus());
    await started();
    const rejected = expect(status).rejects.toMatchObject({
      name: "AbortError",
    });
    const cancelled = login.cancel();

    expect(requests[0].signal.aborted).toBe(true);
    await rejected;
    expect(requests[1]).toMatchObject({ action: "cancel" });
    expect(requests[1].signal.aborted).toBe(false);
    requests[1].respond({ status: "cancelled" });
    await cancelled;
  });

  it("opens the redirect of a completed login", async () => {
    const completed = Effect.runPromise(createLogin().complete());
    await started();
    requests[0].respond({ redirect: REDIRECT });
    await completed;

    expect(window.location.hash).toBe(REDIRECT);
  });

  it.each(["close", "cancel"])(
    "does not leave the page when the login completes after %s",
    async (end) => {
      const page = new AbortController();
      const login = createLogin();
      const completed = Effect.runPromiseExit(login.complete(), {
        signal: page.signal,
      });
      await started();
      if (end === "close") page.abort();
      else void login.cancel();

      // The server accepted the request, so it is not cancelled.
      expect(requests[0]).toMatchObject({ action: "continue" });
      expect(requests[0].signal.aborted).toBe(false);
      requests[0].respond({ redirect: REDIRECT });
      await completed;
      expect(window.location.hash).toBe("");
    },
  );
});
