/** How long each process owner waits after the stop signal before it kills. */
export const STOP_WINDOW_MS = {
  watchdog: 10_000,
  supervisor: 15_000,
  systemd: 30_000,
  // The `drainingSeconds` that the Railway setup gives to memex-core.
  railway: 60_000,
};

// Time to log what is cut and exit before the owner kills the process.
const EXIT_MARGIN_MS = 1_000;

/** The owner names its window in MEMEX_STOP_WINDOW_MS. */
export function resolveStopLimitMs(env) {
  const windowMs = Number(env.MEMEX_STOP_WINDOW_MS);
  return (
    (windowMs > EXIT_MARGIN_MS ? windowMs : STOP_WINDOW_MS.watchdog) -
    EXIT_MARGIN_MS
  );
}
