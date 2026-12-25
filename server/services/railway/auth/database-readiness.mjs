import { Deferred, Effect, Exit, Fiber, Option, Result } from "effect";
import { attempt } from "./operation.mjs";

const TRANSIENT_STARTUP_ERROR_CODES = new Set([
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (starting up / recovery mode)
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EHOSTUNREACH",
]);

const TRANSIENT_STARTUP_MESSAGES = new Set([
  "Connection terminated unexpectedly",
  "timeout exceeded when trying to connect",
]);

const HEALTH_CHECK_TIMEOUT_MS = 3000;

export function formatDatabaseError(error) {
  const name = error instanceof Error ? error.name : "UnknownError";
  const code =
    error && typeof error === "object" && typeof error.code === "string"
      ? error.code
      : null;
  return code ? `${name} (${code})` : name;
}

function isTransientDatabaseStartupError(error) {
  if (!error || typeof error !== "object") return false;
  if (
    typeof error.code === "string" &&
    TRANSIENT_STARTUP_ERROR_CODES.has(error.code)
  )
    return true;
  if (
    typeof error.message === "string" &&
    TRANSIENT_STARTUP_MESSAGES.has(error.message)
  )
    return true;
  return "cause" in error
    ? isTransientDatabaseStartupError(error.cause)
    : false;
}

export const retryStartupDatabaseStep = Effect.fnUntraced(
  function* (label, operation, deadlineMs) {
    let waitMs = 1000;
    for (;;) {
      const result = yield* Effect.result(operation);
      if (Result.isSuccess(result)) return result.success;
      const error = result.failure;
      const remainingMs = deadlineMs - Date.now();
      if (!isTransientDatabaseStartupError(error) || remainingMs <= 0)
        return yield* Effect.fail(error);
      const sleepMs = Math.min(waitMs, remainingMs);
      console.warn(
        `Memex Auth waiting for database during ${label} (${formatDatabaseError(error)}); retrying in ${sleepMs}ms`,
      );
      yield* Effect.sleep(sleepMs);
      waitMs = Math.min(waitMs * 2, 5000);
    }
  },
);

// Callers share one query, so that health checks cannot use up the pool.
export function createReadinessCheck(pool) {
  let probe;

  const query = Effect.suspend(() => {
    let isUsed = false;
    return Effect.acquireUseRelease(
      attempt(() => pool.connect()),
      (client) =>
        Effect.suspend(() => {
          isUsed = true;
          return attempt(() => client.query("select 1"));
        }),
      (client, exit) =>
        Effect.sync(() => client.release(isUsed && Exit.isFailure(exit))),
    );
  });

  const run = Effect.fnUntraced(function* (result) {
    const running = yield* Effect.forkChild(query);
    const exit = yield* Fiber.await(running).pipe(
      Effect.timeoutOption(HEALTH_CHECK_TIMEOUT_MS),
    );
    if (Option.isSome(exit)) {
      yield* Deferred.done(result, exit.value);
    } else {
      const error = new Error("Database readiness check timed out");
      error.name = "TimeoutError";
      error.code = "ETIMEDOUT";
      yield* Deferred.fail(result, error);
      // Share queued probes until checkout settles, even after the HTTP deadline.
      yield* Fiber.interrupt(running);
    }
    probe = undefined;
  });

  return Effect.gen(function* () {
    if (!probe) {
      probe = Deferred.makeUnsafe();
      yield* Effect.forkDetach(run(probe));
    }
    yield* Deferred.await(probe);
  });
}
