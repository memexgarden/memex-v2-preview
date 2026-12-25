import { Effect, Exit } from "effect";

const DEFAULT_CONCURRENCY_REDUCE_STEP = 6;
const DEFAULT_CONCURRENCY_RECOVERY_STEP = 2;
const DEFAULT_SUCCESS_STREAK_FOR_RECOVERY = 6;

/**
 * Adaptive Groq upload pool: starts at `maxConcurrency`, drops toward
 * `minConcurrency` on 429/503 backpressure, and recovers after consecutive
 * successes. Tracks transcription wall-clock span across all uploads. An
 * upload that is stopped leaves the pool, also while it waits.
 */
export function createAdaptiveGroqUploader({
  maxConcurrency,
  minConcurrency,
  reduceStep = DEFAULT_CONCURRENCY_REDUCE_STEP,
  recoveryStep = DEFAULT_CONCURRENCY_RECOVERY_STEP,
  successStreakForRecovery = DEFAULT_SUCCESS_STREAK_FOR_RECOVERY,
  onConcurrencyChange = null,
}) {
  const safeMax = Math.max(1, maxConcurrency);
  const safeMin = Math.max(1, Math.min(minConcurrency, safeMax));
  let currentConcurrency = safeMax;
  let successStreak = 0;
  let activeCount = 0;
  let firstStartedAt = null;
  let lastFinishedAt = null;
  const pending = [];

  const pump = () => {
    while (activeCount < currentConcurrency && pending.length > 0) {
      activeCount += 1;
      firstStartedAt ??= Date.now();
      pending.shift()();
    }
  };

  const waitForSlot = Effect.callback((resume) => {
    const start = () => resume(Effect.void);
    pending.push(start);
    pump();
    return Effect.sync(() => {
      const index = pending.indexOf(start);
      if (index !== -1) pending.splice(index, 1);
    });
  });

  const onBackpressure = () => {
    const previous = currentConcurrency;
    // With no upper limit the current limit is infinite, so
    // narrow from the requests actually in flight.
    currentConcurrency = Math.max(
      safeMin,
      Math.min(currentConcurrency, activeCount) - reduceStep,
    );
    successStreak = 0;
    if (currentConcurrency !== previous) {
      onConcurrencyChange?.({
        reason: "backpressure",
        previousConcurrency: previous,
        currentConcurrency,
      });
    }
  };

  const releaseSlot = (exit) =>
    Effect.sync(() => {
      lastFinishedAt = Date.now();
      activeCount -= 1;
      if (Exit.isSuccess(exit)) {
        successStreak += 1;
        if (
          successStreak >= successStreakForRecovery &&
          currentConcurrency < safeMax
        ) {
          const previous = currentConcurrency;
          currentConcurrency = Math.min(
            safeMax,
            currentConcurrency + recoveryStep,
          );
          successStreak = 0;
          onConcurrencyChange?.({
            reason: "recovery",
            previousConcurrency: previous,
            currentConcurrency,
          });
        }
      }
      pump();
    });

  return {
    /** `task` makes the Effect of one upload. */
    enqueue: (task) =>
      Effect.uninterruptibleMask((restore) =>
        restore(waitForSlot).pipe(
          Effect.andThen(
            restore(task({ onBackpressure })).pipe(Effect.onExit(releaseSlot)),
          ),
        ),
      ),
    getTranscriptionDurationMs() {
      if (firstStartedAt == null || lastFinishedAt == null) {
        return 0;
      }
      return Math.max(0, lastFinishedAt - firstStartedAt);
    },
    getCurrentConcurrency() {
      return currentConcurrency;
    },
  };
}
