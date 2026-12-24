import type { Effect, Scope } from "effect";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, vi } from "vitest";
import {
  installExpectedConsoleCallTracker,
  type ConsoleMethodName,
  type ExpectedConsoleCallTracker,
} from "@app/common/features/core/utils/expected-console";
import type { BackendSentryCaptureOptions } from "../../error-handling/types";
import type {
  BackgroundWorkerRunner,
  BackgroundWorkerRunnerFactory,
} from "../types";

const factories = new Map<string, BackgroundWorkerRunnerFactory>();

/** The errors that the runtime gave to Sentry. */
export const sentryReports: Array<{
  error: unknown;
  options: BackendSentryCaptureOptions;
}> = [];

/** Module for `vi.mock("./registry")`: the runners that a test registered. */
export const testRegistryModule = {
  backgroundRunnerFactories: factories,
  getAvailableBackgroundRunnerNames: () => [...factories.keys()],
};

/** Module for `vi.mock` of the Sentry service: records instead of sends. */
export const testSentryModule = {
  BackendSentryService: class {
    captureException(error: unknown, options: BackendSentryCaptureOptions) {
      sentryReports.push({ error, options });
    }
  },
};

export const RUN_TOKEN = "run-token";
export const STORAGE_TOKEN = "storage-token";
const SIGNALS = ["SIGINT", "SIGTERM"] as const;

type RunnerOverrides = Partial<BackgroundWorkerRunner>;

const openServers: http.Server[] = [];
const consoleTrackers: ExpectedConsoleCallTracker[] = [];
let signalListeners: Map<string, Set<NodeJS.SignalsListener>>;

/** Allows the log line, and fails the test when it occurs less than `minCalls`. */
export function expectLog(
  method: ConsoleMethodName,
  message: string,
  minCalls = 1,
) {
  consoleTrackers.push(
    installExpectedConsoleCallTracker([
      {
        method,
        messageIncludes: `[background-workers] ${message}`,
        minCalls,
      },
    ]),
  );
}

export function registerRunner(
  name: string,
  overrides: RunnerOverrides = {},
  beforeCreate?: () => Promise<void>,
) {
  const factory: BackgroundWorkerRunnerFactory = async () => {
    await beforeCreate?.();
    return {
      start: async () => {},
      run: async () => ({}),
      ...overrides,
    };
  };
  factories.set(name, factory);
}

/** Lets a test hold work at one point, and learn that the work got there. */
export function createGate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open: () => open(), opened };
}

function getOrigin(server: http.Server) {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function startRuntime(
  enabledRunnerNames: string[] = [],
  options: {
    waitForPredecessor?: Effect.Effect<void, unknown, Scope.Scope>;
  } = {},
) {
  vi.stubEnv("ENABLED_BACKGROUND_RUNNERS", enabledRunnerNames.join(","));
  expectLog("info", "", 0);
  const { startBackgroundWorkersRuntime } = await import("./runtime");
  const server = await startBackgroundWorkersRuntime(0, options);
  openServers.push(server);
  // A stop during the start gives a server that is closed again.
  return server.listening ? getOrigin(server) : "";
}

export async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  openServers.push(server);
  return getOrigin(server);
}

export function post(
  url: string,
  options: { token?: string; body?: string; signal?: AbortSignal } = {},
) {
  return fetch(url, {
    method: "POST",
    headers: {
      "x-request-id": "request-1",
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ?? "{}",
    signal: options.signal,
  });
}

/** Gives each test its own environment, and closes what the test opened. */
export function setUpRuntimeTests() {
  beforeEach(() => {
    factories.clear();
    sentryReports.length = 0;
    vi.stubEnv("MEMEX_MEDIA_TRANSCRIPTION_ENABLED", "false");
    vi.stubEnv("MEDIA_TRANSCRIPTION_SERVICE_URL", "http://127.0.0.1:1/unused");
    vi.stubEnv("MEMEX_IDLE_SLEEP_MINUTES", "");
    vi.stubEnv("BACKGROUND_WORKER_SERVICE_TOKEN", RUN_TOKEN);
    vi.stubEnv("MEMEX_STORAGE_WORKER_TOKEN", STORAGE_TOKEN);
    signalListeners = new Map(
      SIGNALS.map((signal) => [signal, new Set(process.listeners(signal))]),
    );
  });

  afterEach(async () => {
    await Promise.all(
      openServers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
          }),
      ),
    );
    for (const signal of SIGNALS) {
      for (const listener of process.listeners(signal)) {
        if (!signalListeners.get(signal)?.has(listener)) {
          process.off(signal, listener);
        }
      }
    }
    vi.unstubAllEnvs();
    const trackers = consoleTrackers.splice(0);
    for (const tracker of trackers) tracker.restore();
    for (const tracker of trackers) tracker.assertExpectedCalls();
  });
}
