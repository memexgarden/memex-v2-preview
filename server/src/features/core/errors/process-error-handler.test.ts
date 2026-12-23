import type { BrowserClient } from "@sentry/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A recording client in place of the real SDK: no event leaves the process.
type ClientOptions = ConstructorParameters<typeof BrowserClient>[0];
type CaptureHint = NonNullable<
  Parameters<BrowserClient["captureException"]>[1]
>;
const sdk = vi.hoisted(() => ({
  clients: [] as ClientOptions[],
  captured: [] as Array<{ error: unknown; params: CaptureHint }>,
  flush: (): Promise<boolean> => Promise.resolve(true),
}));

vi.mock("@sentry/browser", () => ({
  defaultStackParser: () => [],
  makeFetchTransport: () => {
    throw new Error("The test SDK never sends");
  },
  BrowserClient: class {
    constructor(options: ClientOptions) {
      sdk.clients.push(options);
    }
    captureException(error: unknown, params: CaptureHint) {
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
    const flushStarted = new Promise<void>((resolve) => {
      sdk.flush = () => {
        resolve();
        return new Promise(() => undefined);
      };
    });
    const { captureBackendSentryException } = await loadProcess();

    expect(
      await captureBackendSentryException(
        new Error("x"),
        { context: "test" },
        { flushTimeoutMs: 1 },
      ),
    ).toBe(false);

    // The limit ends only the wait. Without this, a late report reaches the next test.
    await flushStarted;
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

it("keeps a local failure intact and sends only diagnostics to Sentry", async () => {
  const { captureBackendSentryException } = await loadProcess();
  const error = Object.assign(new Error(import.meta.url), {
    code: "ETIMEDOUT",
    status: 504,
  });
  const options = {
    context: "test",
    extras: {
      message: error.message,
      url: error.message,
      status: error.status,
    },
  };
  expect(await captureBackendSentryException(error, options)).toBe(true);
  expect(sdk.captured[0]?.error).toBe(error);
  const client = sdk.clients[0]!;
  const event = await client.beforeSend?.(
    {
      type: undefined,
      exception: { values: [{ value: error.message }] },
      request: { url: error.message },
      extra: options.extras,
      tags: { context: options.context },
    },
    sdk.captured[0]!.params,
  );
  expect(event).toMatchObject({
    tags: { context: options.context, "failure-kind": "timeout" },
    extra: { code: error.code, status: error.status },
  });
  expect(JSON.stringify(event)).not.toContain(error.message);
});

it("does not report an interrupted read but still reports an active AbortError", async () => {
  const { captureBackendSentryException } = await loadProcess();
  const { Cause } = await import("effect");
  const options = { context: "test" };
  expect(await captureBackendSentryException(Cause.interrupt(), options)).toBe(
    false,
  );
  const error = new DOMException("Aborted", "AbortError");
  expect(await captureBackendSentryException(Cause.fail(error), options)).toBe(
    true,
  );
  expect(sdk.captured.map((entry) => entry.error)).toEqual([error]);
});
