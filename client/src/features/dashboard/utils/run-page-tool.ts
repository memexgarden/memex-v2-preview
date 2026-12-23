import { Effect } from "effect";

function dashboardClosed(signal: AbortSignal): Effect.Effect<never, Error> {
  return Effect.callback((resume) => {
    const close = () =>
      resume(
        Effect.fail(
          new Error("The Memex dashboard closed before the tool ran"),
        ),
      );
    if (signal.aborted) return close();
    signal.addEventListener("abort", close, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", close));
  });
}

/**
 * Runs a page tool for browser agents, whose API needs a Promise. A dashboard
 * that closes stops the load. A tool that started finishes, because it can
 * close the dashboard itself.
 */
export function runPageTool<Target, Output>({
  signal,
  load,
  execute,
}: {
  signal: AbortSignal;
  load: Effect.Effect<Target, unknown>;
  execute: (target: Target) => Effect.Effect<Output, unknown>;
}): Promise<Output> {
  const closed = dashboardClosed(signal);
  return Effect.runPromise(
    Effect.raceFirst(closed, load).pipe(
      Effect.flatMap((target) => (signal.aborted ? closed : execute(target))),
    ),
  );
}
