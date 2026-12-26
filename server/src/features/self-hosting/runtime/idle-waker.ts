import { Cause, Effect, Schedule } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

const CHECK_RETRY = { times: 5, schedule: Schedule.exponential("1 second") };
const WAKE_RETRY = { times: 5, schedule: Schedule.spaced("3 seconds") };

/**
 * The first wall-clock slot of a schedule after `nowMs`. Slots are the
 * multiples of `intervalMs` since the Unix epoch, so every process that hosts
 * the waker ticks at the same instants (for 15 minutes: :00, :15, :30, :45).
 */
export function nextScheduleSlotMs(intervalMs: number, nowMs: number): number {
  return (Math.floor(nowMs / intervalMs) + 1) * intervalMs;
}

type IdleWakerCheck = {
  name: string;
  /** Acts only when the first column of the first row is `true`. */
  onlyIfSql: string;
};

export type IdleWakerStartupCheck = IdleWakerCheck & {
  /** Continues the work in this process. Without it the workers wake. */
  resume?: () => Promise<void>;
};

export type IdleWakerSchedule = IdleWakerCheck & {
  /** Ticks fall on the wall-clock slots of `nextScheduleSlotMs`. */
  intervalMs: number;
};

export type StartIdleWakerOptions = {
  /** HTTP(S) URL to GET when waking background workers. */
  workersWakeUrl: string;
  schedules: readonly IdleWakerSchedule[];
  /** Checked once after the start, for work that a stopped process left. */
  startupChecks: readonly IdleWakerStartupCheck[];
  isDue: (sql: string) => Effect.Effect<boolean, unknown>;
  logger: LoggerServiceInterface;
  captureError: (
    error: unknown,
    options: { context: string; extras: Record<string, string> },
  ) => void | Promise<unknown>;
  fetchImpl?: typeof fetch;
};

export type IdleWakerHandle = { stop(): Promise<void> };

/**
 * Wakes sleeping workers for the work that no caller asks for: schedules, and
 * work that a stopped process left. All other work wakes them with its call.
 */
export function startIdleWaker(
  options: StartIdleWakerOptions,
): IdleWakerHandle {
  const { logger, workersWakeUrl } = options;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const lifetime = new AbortController();

  const report = (error: unknown, step: string, reason: string) =>
    Effect.sync(() => {
      logger.error("[idle-waker] step failed", { step, reason, error });
      void options.captureError(error, {
        context: `self-hosting:idle-waker:${step}`,
        extras: { reason },
      });
    });

  // A check that cannot run counts as due, so no work is skipped.
  const isDue = (check: IdleWakerCheck) =>
    options.isDue(check.onlyIfSql).pipe(
      Effect.retry(CHECK_RETRY),
      Effect.catch((error) =>
        report(error, "check", check.name).pipe(Effect.as(true)),
      ),
    );

  const wakeWorkers = (reason: string) =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await fetchImpl(workersWakeUrl, { signal });
        await response.body?.cancel();
        // Workers answer 503 while their runners are still starting; the
        // process is up, so the wake worked.
        if (!response.ok && response.status !== 503) {
          throw new Error(
            `Workers wake GET ${workersWakeUrl} returned HTTP ${response.status}`,
          );
        }
      },
      catch: (error) => error,
    }).pipe(
      Effect.timeout("15 seconds"),
      Effect.retry(WAKE_RETRY),
      Effect.catch((error) => report(error, "wake", reason)),
    );

  const runStartupChecks = Effect.gen(function* () {
    const wakeReasons: string[] = [];
    for (const check of options.startupChecks) {
      if (!(yield* isDue(check))) continue;
      const { resume } = check;
      if (!resume) {
        wakeReasons.push(check.name);
        continue;
      }
      yield* Effect.tryPromise({ try: resume, catch: (error) => error }).pipe(
        Effect.catch((error) => report(error, "resume", check.name)),
      );
    }
    if (wakeReasons.length > 0) yield* wakeWorkers(wakeReasons.join(","));
  });

  const runSchedule = (schedule: IdleWakerSchedule) =>
    Effect.gen(function* () {
      let slotMs = nextScheduleSlotMs(schedule.intervalMs, Date.now());
      for (;;) {
        yield* Effect.sleep(Math.max(0, slotMs - Date.now()));
        if (yield* isDue(schedule)) yield* wakeWorkers(schedule.name);
        slotMs = nextScheduleSlotMs(
          schedule.intervalMs,
          Math.max(slotMs, Date.now()),
        );
      }
    });

  const running = runBoundaryEffect(
    Effect.all([runStartupChecks, ...options.schedules.map(runSchedule)], {
      concurrency: "unbounded",
      discard: true,
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : report(Cause.squash(cause), "run", "idle-waker"),
      ),
    ),
    { signal: lifetime.signal },
    // Only a stop ends the run with an error: the Effect reports all others.
  ).catch(() => undefined);

  return {
    async stop() {
      lifetime.abort();
      await running;
    },
  };
}
