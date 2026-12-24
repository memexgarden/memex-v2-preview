import { Effect, Schedule } from "effect";

/**
 * Saves how a run ended. A short database fault must not leave the run
 * "running" or its session locked, so this tries three times. Use it only for
 * a write that can run again.
 */
export function saveOutcome<Result>(
  save: Effect.Effect<Result, unknown>,
): Effect.Effect<Result, unknown> {
  return save.pipe(
    Effect.retry({ times: 2, schedule: Schedule.exponential("200 millis") }),
  );
}
