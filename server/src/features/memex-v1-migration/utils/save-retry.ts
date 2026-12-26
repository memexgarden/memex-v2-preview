import { Effect } from "effect";

export function isRetryableSaveDatabaseError(error: unknown): boolean {
  let current: unknown = error;
  const seen = new Set<unknown>();

  while (current && !seen.has(current)) {
    seen.add(current);
    if (typeof current === "string") {
      const message = current.toLowerCase();
      return (
        message.includes("lock timeout") ||
        message.includes("could not obtain lock") ||
        message.includes("canceling statement due to statement timeout") ||
        message.includes("could not query the database for the schema cache")
      );
    }
    if (typeof current !== "object") return false;
    const candidate = current as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      cause?: unknown;
    };
    const message = [candidate.message, candidate.details, candidate.hint]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
      .toLowerCase();
    if (
      candidate.code === "55P03" ||
      (candidate.code === "57014" && message.includes("statement timeout"))
    ) {
      return true;
    }
    if (
      message.includes("lock timeout") ||
      message.includes("could not obtain lock") ||
      message.includes("canceling statement due to statement timeout") ||
      message.includes("could not query the database for the schema cache")
    ) {
      return true;
    }
    current = candidate.cause;
  }

  return false;
}

function saveLockRetryDelayMilliseconds(attempt: number): number {
  const baseDelayMs = Math.min(4_000, 250 * 2 ** Math.max(0, attempt - 1));
  return baseDelayMs + Math.floor(Math.random() * baseDelayMs);
}

/** Tries a save again when the database was busy. A stop ends the wait. */
export function saveWithLockRetry<A>(
  save: Effect.Effect<A, unknown>,
  logRetry: (attempt: number, delayMs: number) => void,
  attempt = 1,
): Effect.Effect<A, unknown> {
  return save.pipe(
    Effect.catch((error) => {
      if (attempt >= 5 || !isRetryableSaveDatabaseError(error)) {
        return Effect.fail(error);
      }
      const delayMs = saveLockRetryDelayMilliseconds(attempt);
      logRetry(attempt, delayMs);
      return Effect.interruptible(Effect.sleep(delayMs)).pipe(
        Effect.andThen(saveWithLockRetry(save, logRetry, attempt + 1)),
      );
    }),
  );
}
