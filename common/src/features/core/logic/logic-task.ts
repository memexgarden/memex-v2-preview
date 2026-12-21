import { Cause, Effect, Exit, Result } from "effect";
import type { LoggerServiceInterface } from "../services/types.js";

const UNEXPECTED_TASK_ERROR = "An unexpected error occurred";

type TaskOutcome =
  | { kind: "success" }
  | { kind: "interrupted" }
  | { kind: "error"; error: unknown; message: string }
  | { kind: "defect"; message: string };

function readTaskErrorMessage(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return String(error);
}

function isErrorLogger(
  value: unknown,
): value is Pick<LoggerServiceInterface, "error"> {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "function"
  );
}

function readLogger(
  deps: unknown,
): Pick<LoggerServiceInterface, "error"> | null {
  if (typeof deps !== "object" || deps === null) {
    return null;
  }
  const services = "services" in deps ? deps.services : null;
  return services &&
    typeof services === "object" &&
    "logger" in services &&
    isErrorLogger(services.logger)
    ? services.logger
    : null;
}

function reportTaskDefect(deps: unknown, task: string, defect: unknown): void {
  const logger = readLogger(deps);
  if (!logger) {
    return;
  }
  try {
    logger.error("Logic task failed with an unexpected defect", {
      task,
      error: defect,
    });
  } catch {
    // Defect reporting must never reject the task promise.
    return;
  }
}

function resolveEffectExit<E>(
  exit: Exit.Exit<void, E>,
  deps: unknown,
  task: string,
): TaskOutcome {
  if (Exit.isSuccess(exit)) {
    return { kind: "success" };
  }

  const { cause } = exit;
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) {
    reportTaskDefect(deps, task, defect.success);
  }

  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) {
    return {
      kind: "error",
      error: expected.success,
      message: readTaskErrorMessage(expected.success),
    };
  }

  if (Result.isSuccess(defect)) {
    return { kind: "defect", message: UNEXPECTED_TASK_ERROR };
  }

  if (Cause.hasInterruptsOnly(cause)) {
    return { kind: "interrupted" };
  }

  reportTaskDefect(deps, task, Cause.squash(cause));
  return { kind: "defect", message: UNEXPECTED_TASK_ERROR };
}

function promiseError(error: unknown): TaskOutcome {
  return {
    kind: "error",
    error,
    message: error instanceof Error ? error.message : String(error),
  };
}

export function runTask<E>({
  task,
  signal,
  deps,
  name,
}: {
  task: () => Promise<void> | Effect.Effect<void, E>;
  signal: AbortSignal;
  deps: unknown;
  name: string;
}): Promise<TaskOutcome> {
  try {
    const work = task();
    if (Effect.isEffect(work)) {
      if (signal.aborted) {
        return Promise.resolve({ kind: "interrupted" });
      }
      return Effect.runPromiseExit(work, { signal }).then((exit) =>
        resolveEffectExit(exit, deps, name),
      );
    }
    return work.then((): TaskOutcome => ({ kind: "success" }), promiseError);
  } catch (error) {
    return Promise.resolve(promiseError(error));
  }
}
