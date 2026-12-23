import { Cause, Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { BackgroundSentryErrorHandlingService } from "./background-sentry-error-handling-service";
import {
  CallbackErrorHandlingService,
  type ErrorHandlingReport,
} from "./callback-error-handling-service";
import { DiagnosticLoggerService } from "./diagnostic-logger-service";

const sdk = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("../utils/sentry-client", () => ({
  createBackgroundSentryClient: () => sdk,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("keeps the local failure and reports only safe metadata to the host", () => {
  const reports: ErrorHandlingReport[] = [];
  const host = new CallbackErrorHandlingService({
    report: (report) => void reports.push(report),
  });
  const consoleLogger = new MemoryLoggerService();
  const logger = new DiagnosticLoggerService({
    consoleLogger,
    captureError: host.captureError,
    captureMessage: host.captureMessage,
  });
  const cause = new Error(import.meta.url);
  const error = Object.assign(new Error(cause.message, { cause }), {
    issues: [{ path: "url", message: cause.message }],
  });
  logger.error("auth-global-plugin:load-session", { error });
  expect(consoleLogger.entries[0]?.fields?.error).toBe(error);
  expect(error.cause).toBe(cause);
  expect(reports).toHaveLength(1);
  const report = reports[0];
  if (report?.type !== "error" || !(report.error instanceof Error))
    throw new Error("Missing error");
  expect(report.error.name).toBe("ValidationError");
  expect(report.error.message).not.toContain(cause.message);
  expect(report.error.stack).not.toContain(cause.message);
  expect(report.error.cause).toBeUndefined();
});

it("ignores interruptions and keeps independent failures when a queued report throws", async () => {
  vi.stubEnv("MODE", "production");
  vi.stubEnv("VITE_SENTRY_DSN", "https://public@sentry.invalid/1");
  const logger = new MemoryLoggerService();
  const service = new BackgroundSentryErrorHandlingService({ logger });
  const options = { context: "load", errorClass: "yellow" } as const;
  const failure = new Error("Failed to load");
  const timeout = new DOMException("Timed out", "TimeoutError");
  sdk.captureException.mockImplementationOnce(() => {
    throw failure;
  });
  service.captureError(Cause.interrupt(), options);
  service.captureError(Cause.die(failure), options);
  service.captureError(Cause.fail(timeout), options);
  await vi.waitFor(() => expect(sdk.captureException).toHaveBeenCalledTimes(2));
  expect(sdk.captureException.mock.calls[0]?.[0]).toBe(failure);
  expect(sdk.captureException.mock.calls[1]?.[0]).toBe(timeout);
  expect(logger.entries).toHaveLength(1);
  sdk.captureException.mockImplementationOnce(() => {
    throw failure;
  });
  service.captureError(failure, options);
  expect(logger.entries).toHaveLength(2);
});

it("keeps the public logger usable when its reporter rejects", async () => {
  const consoleLogger = new MemoryLoggerService();
  const delivery = Promise.withResolvers<void>();
  const logger = new DiagnosticLoggerService({
    consoleLogger,
    captureError: () => delivery.promise,
    captureMessage: () => {
      throw new Error("Unexpected message");
    },
  });
  logger.error("load", { error: Cause.interrupt() });
  const original = new Error("Auth session lookup failed");
  logger.error("auth-global-plugin:load-session", { error: original });
  const failed = new Error("Report delivery failed");
  delivery.reject(failed);
  await vi.waitFor(() => expect(consoleLogger.entries).toHaveLength(2));
  expect(consoleLogger.entries[0]?.fields?.error).toBe(original);
  expect(consoleLogger.entries[1]?.fields?.error).toBe(failed);
});

it("reports a task defect once and keeps it out of the task message", async () => {
  const reports: ErrorHandlingReport[] = [];
  const host = new CallbackErrorHandlingService({
    report: (report) => void reports.push(report),
  });
  const logger = new DiagnosticLoggerService({
    consoleLogger: new MemoryLoggerService(),
    captureError: host.captureError,
    captureMessage: host.captureMessage,
  });
  const defect = new TypeError(import.meta.url);
  const result = await runTask({
    task: () => Effect.die(defect),
    signal: new AbortController().signal,
    name: "loadSession",
    deps: { services: { logger } },
  });
  expect(result.kind).toBe("defect");
  expect(JSON.stringify(result)).not.toContain(defect.message);
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    type: "error",
    error: { name: "Defect" },
  });
});
