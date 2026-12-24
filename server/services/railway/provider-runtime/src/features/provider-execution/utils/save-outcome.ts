import { Effect, Schedule } from "effect";
import { attempt } from "../../core/utils/attempt";

/**
 * Saves how a run ended. A short database fault must not leave the run
 * "running" or its session locked, so this tries three times. Use it only for
 * a write that can run again.
 */
export function saveOutcome<Result>(
  save: () => Promise<Result>,
): Effect.Effect<Result, unknown> {
  return attempt(save).pipe(
    Effect.retry({ times: 2, schedule: Schedule.exponential("200 millis") }),
  );
}
