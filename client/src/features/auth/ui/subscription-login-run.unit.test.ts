// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatgptLoginService } from "../services/chatgpt-login-service";
import { ClaudeLoginService } from "../services/claude-login-service";
import { GrokLoginService } from "../services/grok-login-service";
import { createAuthFormLogic } from "./test-auth-form-logic";

const TOKEN = "a".repeat(43);
const REDIRECT = "#signed-in";
const POLL_MS = 2000;
const WAITING = { status: "waiting_for_user" };

type Logic = ReturnType<typeof createAuthFormLogic>["logic"];

const PROVIDERS = [
  {
    provider: "chatgpt",
    Service: ChatgptLoginService,
    cancel: (logic: Logic) => logic.cancelChatgptLogin(),
  },
  {
    provider: "claude",
    Service: ClaudeLoginService,
    cancel: (logic: Logic) => logic.cancelClaudeLogin(),
  },
  {
    provider: "grok",
    Service: GrokLoginService,
    cancel: (logic: Logic) => logic.cancelGrokLogin(),
  },
];

const requests: {
  action: string | null;
  signal: AbortSignal;
  respond: (data: unknown, status?: number) => void;
}[] = [];
const actions = () => requests.map(({ action }) => action);
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const response = Promise.withResolvers<Response>();
    const signal = init.signal!;
    signal.addEventListener("abort", () => response.reject(signal.reason));
    requests.push({
      action: (init.body as URLSearchParams | undefined)?.get("action") ?? null,
      signal,
      respond: (data, status = 200) =>
        response.resolve(Response.json(data, { status })),
    });
    return response.promise;
  });
});

afterEach(() => {
  requests.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe.each(PROVIDERS)("$provider login", ({ provider, Service, cancel }) => {
  const open = async () => {
    window.history.replaceState(
      null,
      "",
      `/#${provider}_login=${TOKEN}&${provider}_secret=${TOKEN}`,
    );
    const { logic, logger } = createAuthFormLogic({
      [`${provider}Login`]: new Service({
        origin: "https://memex.example.com",
      }),
    });
    await logic.initialize();
    await flush();
    return { logic, logger };
  };
  const end = (logic: Logic, how: string) =>
    how === "close" ? logic.cleanup() : cancel(logic);

  it("opens the redirect of a completed login", async () => {
    await open();
    requests[0].respond({ status: "completed" });
    await flush();
    expect(actions()).toEqual(["start", "continue"]);
    requests[1].respond({ redirect: REDIRECT });
    await flush();

    expect(window.location.hash).toBe(REDIRECT);
  });

  it.each([
    ["refused", { error_description: "No access" }, 403, "No access"],
    ["empty", null, 200, "sign-in failed. Please start again."],
  ])("shows a failure for a %s reply", async (_name, data, status, error) => {
    const { logic } = await open();
    requests[0].respond(data, status);
    await flush();

    expect(logic.state).toMatchObject({
      [`${provider}Pairing`]: { status: "failed" },
      isLoading: false,
      error: expect.stringContaining(error),
    });
  });

  it("shows a failure when the redirect address is not valid", async () => {
    const { logic } = await open();
    requests[0].respond({ status: "completed" });
    await flush();
    requests[1].respond({ redirect: "http://[" });
    await flush();

    expect(logic.state).toMatchObject({
      [`${provider}Pairing`]: { status: "failed" },
      isLoading: false,
    });
  });

  it.each(["close", "cancel"])(
    "stops a running status read on %s",
    async (how) => {
      const { logic } = await open();
      requests[0].respond(WAITING);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(actions()).toEqual(["start", null]);

      await end(logic, how);
      await flush();
      expect(requests[1].signal.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(POLL_MS * 2);
      expect(actions()).toEqual(
        how === "cancel" ? ["start", null, "cancel"] : ["start", null],
      );
    },
  );

  it.each(["close", "cancel"])(
    "keeps the accepted completion but not its redirect after %s",
    async (how) => {
      const { logic } = await open();
      requests[0].respond({ status: "completed" });
      await flush();
      await end(logic, how);
      await flush();
      expect(requests[1].signal.aborted).toBe(false);

      requests[1].respond({ redirect: REDIRECT });
      await flush();
      expect(window.location.hash).toBe("");
    },
  );

  it("ignores a start that fails after cancel", async () => {
    const { logic } = await open();
    await cancel(logic);
    await flush();
    expect(requests[0].signal.aborted).toBe(false);
    requests[0].respond({ error_description: "Too late" }, 500);
    await flush();

    expect(logic.state).toMatchObject({
      [`${provider}Pairing`]: null,
      error: null,
    });
  });

  it("keeps a login that starts while the last one cancels", async () => {
    const login = new Service({ origin: "https://memex.example.com" });
    const hash = `#${provider}_login=${TOKEN}&${provider}_secret=${TOKEN}`;
    login.resume(hash);
    void Effect.runPromise(login.cancel());
    await flush();
    login.resume(hash);
    requests[0].respond({ status: "cancelled" });
    await flush();

    expect(login.resume()).toBe(true);
  });
});
