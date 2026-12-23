import { Cause, Effect, Exit, Result } from "effect";
import type { LoggerServiceInterface } from "../services/types.js";

const UNEXPECTED_TASK_ERROR = "An unexpected error occurred";

type TaskOutcome =
  | { kind: "success" }
  | { kind: "interrupted" }
  | { kind: "error"; error: unknown; message: string }
  | { kind: "defect"; error: unknown; message: string; reported: boolean };

// A page save crosses a rejecting Promise boundary before executeTask sees it.
export class TaskExitError extends Error {
  constructor(
    readonly outcome: Extract<TaskOutcome, { kind: "interrupted" | "defect" }>,
  ) {
    super(outcome.kind === "defect" ? outcome.message : "Task interrupted", {
      cause: outcome.kind === "defect" ? outcome.error : undefined,
    });
  }
}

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

function taskDefect(deps: unknown, task: string, error: unknown): TaskOutcome {
  const logger = readLogger(deps);
  try {
    logger?.error("Logic task failed with an unexpected defect", {
      task,
      error,
    });
  } catch {
    // Defect reporting must never reject the task promise.
  }
  return {
    kind: "defect",
    error,
    message: UNEXPECTED_TASK_ERROR,
    reported: !!logger,
  };
}

function taskFailure({
  error,
  deps,
  name,
  defect = false,
}: {
  error: unknown;
  deps: unknown;
  name: string;
  defect?: boolean;
}): TaskOutcome {
  if (error instanceof TaskExitError) {
    const { outcome } = error;
    return outcome.kind === "defect" && !outcome.reported
      ? taskDefect(deps, name, outcome.error)
      : outcome;
  }
  return defect
    ? taskDefect(deps, name, error)
    : { kind: "error", error, message: readTaskErrorMessage(error) };
}

function resolveEffectExit<E>(
  exit: Exit.Exit<void, E>,
  deps: unknown,
  name: string,
): TaskOutcome {
  if (Exit.isSuccess(exit)) {
    return { kind: "success" };
  }

  const { cause } = exit;
  if (Cause.hasInterruptsOnly(cause)) {
    return { kind: "interrupted" };
  }
  const defect = Cause.findDefect(cause);
  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) {
    // A failed finalizer can add a defect to a validation failure.
    if (Result.isSuccess(defect)) {
      taskDefect(deps, name, defect.success);
    }
    return taskFailure({ error: expected.success, deps, name });
  }
  return taskFailure({
    error: Result.isSuccess(defect) ? defect.success : Cause.squash(cause),
    deps,
    name,
    defect: true,
  });
}

export function runTask<E>({
  task,
  signal,
  deps,
  name,
}: {
  task: () => Promise<void> | Effect.Effect<void, E>;
  signal?: AbortSignal;
  deps: unknown;
  name: string;
}): Promise<TaskOutcome> {
  const promiseError = (error: unknown) => taskFailure({ error, deps, name });
  try {
    const work = task();
    if (Effect.isEffect(work)) {
      if (signal?.aborted) {
        return Promise.resolve({ kind: "interrupted" });
      }
      return Effect.runPromiseExit(work, signal && { signal }).then((exit) =>
        resolveEffectExit(exit, deps, name),
      );
    }
    return work.then((): TaskOutcome => ({ kind: "success" }), promiseError);
  } catch (error) {
    return Promise.resolve(promiseError(error));
  }
}
