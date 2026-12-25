/** How long each process owner waits after the stop signal before it kills. */
export const STOP_WINDOW_MS = {
  watchdog: 10_000,
  supervisor: 15_000,
  systemd: 30_000,
  // The provider runtime can need most of a minute to finish a login refresh and save it.
  providerRuntime: 60_000,
  // The `drainingSeconds` that the Railway setup gives to memex-core.
  railway: 60_000,
};

/** The window of a service that the launcher itself stops. */
export function serviceStopWindowMs(service) {
  return service.stopWindowMs ?? STOP_WINDOW_MS.supervisor;
}

/** Longer than the window of the launcher, so that systemd never kills first. */
export function systemdStopWindowMs(service) {
  return (
    serviceStopWindowMs(service) +
    STOP_WINDOW_MS.systemd -
    STOP_WINDOW_MS.supervisor
  );
}

/** The activator stops removed services one after the other. */
export function activatorStopWindowMs(services) {
  return services.reduce(
    (total, service) => total + serviceStopWindowMs(service),
    5_000,
  );
}

// Time to log what is cut and exit before the owner kills the process.
const EXIT_MARGIN_MS = 1_000;

export function resolveStopLimitMs(env) {
  const windowMs = Number(env.MEMEX_STOP_WINDOW_MS);
  return (
    (windowMs > EXIT_MARGIN_MS ? windowMs : STOP_WINDOW_MS.watchdog) -
    EXIT_MARGIN_MS
  );
}
