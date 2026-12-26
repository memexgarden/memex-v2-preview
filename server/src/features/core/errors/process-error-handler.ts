import { Cause, Effect, Exit, Fiber } from "effect";
import { backendLogger } from "../live/backend-logger";
import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../../error-handling/types";

let processSentryService: BackendSentryServiceInterface | undefined;

const PROCESS_ERROR_HANDLERS_INSTALLED = Symbol.for(
  "memex.core.processErrorHandlersInstalled",
);
const DEFAULT_SENTRY_FLUSH_TIMEOUT_MS = 2_000;

function getErrorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  try {
    const serialized = JSON.stringify(error);
    if (serialized && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Fall through to String(error).
  }

  const fallback = String(error);
  if (fallback && fallback !== "[object Object]") {
    return fallback;
  }

  const constructorName =
    error && typeof error === "object" ? error.constructor?.name : "";
  return constructorName && constructorName !== "Object"
    ? `Unknown ${constructorName} thrown by core process`
    : "Unknown object thrown by core process";
}

export function normalizeCoreProcessError(
  error: unknown,
): Error & { code?: unknown; details?: unknown; hint?: unknown } {
  if (
    error instanceof Error &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error;
  }

  const normalizedError: Error & {
    code?: unknown;
    details?: unknown;
    hint?: unknown;
  } = new Error(getErrorMessage(error));
  if (error && typeof error === "object") {
    normalizedError.cause = error;
    const record = error as Record<string, unknown>;
    for (const key of ["code", "details", "hint"] as const) {
      if (key in record) {
        normalizedError[key] = record[key];
      }
    }
  }
  return normalizedError;
}

function getPromiseType(promise: unknown): string {
  if (!promise || typeof promise !== "object") {
    return typeof promise;
  }

  return promise.constructor?.name ?? "object";
}

export async function captureBackendSentryException(
  error: unknown,
  options: BackendSentryCaptureOptions,
  { flushTimeoutMs = DEFAULT_SENTRY_FLUSH_TIMEOUT_MS } = {},
): Promise<boolean> {
  const report = Effect.gen(function* () {
    const { createProcessSentryService } = yield* Effect.tryPromise({
      try: () => import("../live/create-process-sentry-service"),
      catch: (error) => error,
    });
    const service = (processSentryService ??= createProcessSentryService());
    // The limit ends only the wait. A slow report can still arrive.
    const sending = yield* Effect.forkDetach(
      service.captureExceptionAndFlush(error, options),
    );
    return yield* Fiber.join(sending).pipe(
      Effect.timeoutOrElse({
        duration: flushTimeoutMs,
        orElse: () => Effect.succeed(false),
      }),
    );
  });
  const exit = await Effect.runPromiseExit(report);
  if (Exit.isSuccess(exit)) return exit.value;
  backendLogger.warn("[core] failed to capture process error in Sentry", {
    error: Cause.squash(exit.cause),
  });
  return false;
}

export function installCoreProcessErrorHandlers(
  options: {
    processLike?: Pick<NodeJS.Process, "on" | "exit">;
    flushTimeoutMs?: number;
    onFatalError?: (error: Error, origin: string) => void;
  } = {},
): boolean {
  const processLike = options.processLike ?? process;
  if (Reflect.get(processLike, PROCESS_ERROR_HANDLERS_INSTALLED)) {
    return false;
  }

  Object.defineProperty(processLike, PROCESS_ERROR_HANDLERS_INSTALLED, {
    value: true,
  });

  let fatalExitInProgress = false;
  const handleFatal = (
    rawError: unknown,
    context: string,
    origin: string,
    extras: Record<string, string | number | boolean | null | undefined>,
  ) => {
    const normalizedError = normalizeCoreProcessError(rawError);
    backendLogger.error("[core] fatal process error", {
      origin,
      error: normalizedError,
    });
    if (fatalExitInProgress) {
      return;
    }
    fatalExitInProgress = true;
    options.onFatalError?.(normalizedError, origin);
    void captureBackendSentryException(
      normalizedError,
      {
        context,
        extras,
      },
      { flushTimeoutMs: options.flushTimeoutMs },
    ).finally(() => {
      processLike.exit(1);
    });
  };

  processLike.on("unhandledRejection", (reason, promise) => {
    handleFatal(reason, "core.unhandled-rejection", "unhandledRejection", {
      promiseType: getPromiseType(promise),
    });
  });

  processLike.on("uncaughtException", (error, origin) => {
    handleFatal(
      error,
      "core.uncaught-exception",
      origin || "uncaughtException",
      {
        origin: origin || "uncaughtException",
      },
    );
  });

  return true;
}
