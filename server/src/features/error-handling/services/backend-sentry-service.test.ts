import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackendSentryService } from "./backend-sentry-service";

// The real SDK is replaced by a recording client: no event can leave the
// process, and the test sees whether a client was made and what it sent.
const sdk = vi.hoisted(() => ({
  clients: [] as Array<{ options: unknown }>,
  captured: [] as unknown[],
}));

vi.mock("@sentry/browser", () => ({
  defaultStackParser: () => [],
  makeFetchTransport: () => {
    throw new Error("The test SDK never sends");
  },
  BrowserClient: class {
    constructor(options: unknown) {
      sdk.clients.push({ options });
    }
    captureException(error: unknown) {
      sdk.captured.push(error);
    }
    flush() {
      return Promise.resolve(true);
    }
  },
}));

function createService() {
  return new BackendSentryService({
    dsn: "https://public@sentry.invalid/1",
    // What hosted and self-hosted production report: enabled.
    isEnabled: () => true,
    getEnvironment: () => "development",
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  sdk.clients.length = 0;
  sdk.captured.length = 0;
});

describe("BackendSentryService and MEMEX_DISABLE_SENTRY", () => {
  it("makes no client and sends nothing when MEMEX_DISABLE_SENTRY=1", async () => {
    vi.stubEnv("MEMEX_DISABLE_SENTRY", "1");
    const service = createService();

    const sent = await Effect.runPromise(
      service.captureExceptionAndFlush(new Error("deliberate test failure"), {
        context: "sentry-opt-out-test",
      }),
    );
    service.captureException(new Error("deliberate test failure"), {
      context: "sentry-opt-out-test",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sent).toBe(false);
    expect(sdk.clients).toHaveLength(0);
    expect(sdk.captured).toHaveLength(0);
  });

  it("reports as before when MEMEX_DISABLE_SENTRY is unset", async () => {
    vi.stubEnv("MEMEX_DISABLE_SENTRY", "");
    const service = createService();
    const error = new Error("reported failure");

    const sent = await Effect.runPromise(
      service.captureExceptionAndFlush(error, {
        context: "sentry-opt-out-test",
      }),
    );

    expect(sent).toBe(true);
    expect(sdk.clients).toHaveLength(1);
    expect(sdk.captured).toEqual([error]);
  });
});

it("shares a lazy initialization failure and lets later reports create one client", async () => {
  vi.stubEnv("MEMEX_DISABLE_SENTRY", "");
  const failure = new Error("Sentry initialization failed");
  const getEnvironment = vi
    .fn(() => "development")
    .mockImplementationOnce(() => {
      throw failure;
    });
  const service = new BackendSentryService({
    dsn: "https://public@sentry.invalid/1",
    isEnabled: () => true,
    getEnvironment,
  });
  const report = (error: Error) =>
    Effect.runPromise(
      service.captureExceptionAndFlush(error, { context: "test" }),
    );
  expect(getEnvironment).not.toHaveBeenCalled();
  const errors = [new Error("first"), new Error("second")];
  const failed = await Promise.allSettled(errors.map(report));
  for (const result of failed) {
    expect(result.status).toBe("rejected");
    if (result.status === "rejected") expect(result.reason).toBe(failure);
  }
  expect(getEnvironment).toHaveBeenCalledOnce();
  expect(sdk.captured).toHaveLength(0);
  expect(await Promise.all(errors.map(report))).toEqual([true, true]);
  expect(sdk.clients).toHaveLength(1);
  expect(sdk.captured).toEqual(errors);
});
