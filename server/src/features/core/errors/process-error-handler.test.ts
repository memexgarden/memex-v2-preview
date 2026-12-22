import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A recording client in place of the real SDK: no event leaves the process.
const sdk = vi.hoisted(() => ({
  clients: [] as unknown[],
  captured: [] as Array<{ error: unknown; params: unknown }>,
  flush: (): Promise<boolean> => Promise.resolve(true),
}));

vi.mock("@sentry/browser", () => ({
  defaultStackParser: () => [],
  makeFetchTransport: () => {
    throw new Error("The test SDK never sends");
  },
  BrowserClient: class {
    constructor(options: unknown) {
      sdk.clients.push(options);
    }
    captureException(error: unknown, params: unknown) {
      sdk.captured.push({ error, params });
    }
    flush() {
      return sdk.flush();
    }
  },
}));

const DSN = "https://public@sentry.invalid/1";

/** The module keeps one Sentry service per process, so each test loads it again. */
async function loadProcess() {
  vi.resetModules();
  return import("./process-error-handler");
}

beforeEach(() => {
  vi.stubEnv("MEMEX_DISABLE_SENTRY", "");
  vi.stubEnv("SENTRY_DSN", DSN);
  vi.stubEnv("NODE_ENV", "staging");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sdk.clients.length = 0;
  sdk.captured.length = 0;
  sdk.flush = () => Promise.resolve(true);
});

describe("process error reports", () => {
  it("sends all errors of a process through one client", async () => {
    const { captureBackendSentryException } = await loadProcess();
    const first = new Error("first");
    const second = new Error("second");

    expect(
      await captureBackendSentryException(first, { context: "test" }),
    ).toBe(true);
    await captureBackendSentryException(second, { context: "test" });

    expect(sdk.clients).toHaveLength(1);
    expect(sdk.clients[0]).toMatchObject({ dsn: DSN, environment: "staging" });
    expect(sdk.captured.map(({ error }) => error)).toEqual([first, second]);
  });

  it.each([
    ["in a test process", { NODE_ENV: "test" }],
    ["without a DSN", { SENTRY_DSN: "" }],
  ])("sends nothing %s", async (_name, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const { captureBackendSentryException } = await loadProcess();

    expect(
      await captureBackendSentryException(new Error("x"), { context: "test" }),
    ).toBe(false);
    expect(sdk.clients).toHaveLength(0);
  });

  it("gives up on a slow report after the flush timeout", async () => {
    sdk.flush = () => new Promise(() => undefined);
    const { captureBackendSentryException } = await loadProcess();

    expect(
      await captureBackendSentryException(
        new Error("x"),
        { context: "test" },
        { flushTimeoutMs: 1 },
      ),
    ).toBe(false);
  });

  it("reports an unhandled rejection and then ends the process", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { installCoreProcessErrorHandlers } = await loadProcess();
    const listeners = new Map<string, (...args: unknown[]) => void>();
    let end: (code: unknown) => void = () => undefined;
    const ended = new Promise((resolve) => {
      end = resolve;
    });
    const processLike = {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listeners.set(event, listener);
      },
      exit: (code: unknown) => end(code),
    } as unknown as Pick<NodeJS.Process, "on" | "exit">;

    expect(installCoreProcessErrorHandlers({ processLike })).toBe(true);
    expect(installCoreProcessErrorHandlers({ processLike })).toBe(false);
    listeners.get("unhandledRejection")!({ code: "E1" }, Promise.resolve());

    expect(await ended).toBe(1);
    expect(logged).toHaveBeenCalledOnce();
    expect(sdk.captured[0]).toMatchObject({
      error: { message: '{"code":"E1"}', code: "E1" },
      params: {
        captureContext: { tags: { context: "core.unhandled-rejection" } },
      },
    });
  });
});
