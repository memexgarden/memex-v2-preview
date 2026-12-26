import { Cause, Deferred, Effect, Exit } from "effect";

// A section request that runs much longer than the other sections of the same
// transcription is sent a second time and the first answer wins. A section
// whose request failed after its own retries also gets a second copy, so one
// bad request does not lose the section. Each section gets one copy at most.
const HEDGE_MIN_DELAY_MS = 3_000;
const HEDGE_MEDIAN_FACTOR = 2;
const HEDGE_MIN_SAMPLES = 3;
// Media of one section has no other sections to compare with.
const HEDGE_FALLBACK_DELAY_MS = 6_000;
// Copies while Groq answers 429 or 503 would only add to the pressure.
const HEDGE_PAUSE_AFTER_BACKPRESSURE_MS = 15_000;
const HEDGE_CHECK_INTERVAL_MS = 250;

/**
 * `scope` owns both copies of a section. The slower copy keeps its request
 * after the first answer, and ends with the transcription at the latest.
 */
export function createHedgedGroqSections({ scope, transcribeSectionAudio }) {
  const durations = [];
  let lastBackpressureAt = Number.NEGATIVE_INFINITY;
  const stats = {
    groqHedgeCount: 0,
    groqHedgeWinCount: 0,
    groqFailoverCount: 0,
  };

  const hedgeDelayMs = () => {
    if (durations.length < HEDGE_MIN_SAMPLES) {
      return HEDGE_FALLBACK_DELAY_MS;
    }
    const sorted = [...durations].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return Math.max(HEDGE_MIN_DELAY_MS, HEDGE_MEDIAN_FACTOR * median);
  };

  const transcribe = (args) =>
    Effect.gen(function* () {
      const startedAt = Date.now();
      const answer = yield* Deferred.make();
      let copied = false;
      let running = 0;

      const onBackpressure = () => {
        lastBackpressureAt = Date.now();
        args.onBackpressure?.();
      };
      const run = (isCopy) =>
        Effect.gen(function* () {
          running += 1;
          const attemptStartedAt = Date.now();
          const exit = yield* Effect.exit(
            transcribeSectionAudio({ ...args, onBackpressure }),
          );
          running -= 1;
          if (Exit.isSuccess(exit)) {
            durations.push(Date.now() - attemptStartedAt);
            const isFirst = yield* Deferred.succeed(answer, exit.value);
            if (isFirst && isCopy) stats.groqHedgeWinCount += 1;
            return;
          }
          if (Deferred.isDoneUnsafe(answer)) return;
          if (!copied && !Cause.hasInterrupts(exit.cause)) {
            copied = true;
            stats.groqFailoverCount += 1;
            yield* run(true);
            return;
          }
          if (running > 0) return;
          yield* Deferred.failCause(answer, exit.cause);
        });
      const copyWhenSlow = Effect.gen(function* () {
        while (!copied) {
          yield* Effect.sleep(HEDGE_CHECK_INTERVAL_MS);
          const now = Date.now();
          if (
            copied ||
            now - lastBackpressureAt < HEDGE_PAUSE_AFTER_BACKPRESSURE_MS ||
            now - startedAt < hedgeDelayMs()
          ) {
            continue;
          }
          copied = true;
          stats.groqHedgeCount += 1;
          yield* Effect.forkIn(run(true), scope);
        }
        return yield* Effect.never;
      });

      yield* Effect.forkIn(run(false), scope);
      return yield* Effect.raceFirst(Deferred.await(answer), copyWhenSlow);
    });

  return {
    transcribe,
    getStats: () => ({ ...stats }),
  };
}
