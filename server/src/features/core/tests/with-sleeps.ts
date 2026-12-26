import { Clock, Duration, Effect } from "effect";

/** Runs work whose waits have another length. The time itself stays real. */
export const withSleeps =
  (change: (duration: Duration.Duration) => Duration.Duration) =>
  <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.clockWith((clock) =>
      Effect.provideService(work, Clock.Clock, {
        currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
        currentTimeMillis: clock.currentTimeMillis,
        currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
        currentTimeNanos: clock.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        sleep: (duration) => clock.sleep(change(duration)),
      }),
    );

/** For a test that needs what comes after a wait or a retry, not its length. */
export const withShortWaits = withSleeps((duration) =>
  Duration.min(duration, Duration.millis(50)),
);
