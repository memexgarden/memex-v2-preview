import { Cause, Effect, Exit } from "effect";

/** The Worker answers with a promise, so the Effect of a handler runs here. */
export async function runForClient<A, E>(
  work: Effect.Effect<A, E>,
  {
    signal,
    createClientLeftError,
  }: { signal: AbortSignal; createClientLeftError: () => Error },
): Promise<A> {
  const exit = await Effect.runPromiseExit(work, { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  if (signal.aborted && Cause.hasInterruptsOnly(exit.cause)) {
    throw createClientLeftError();
  }
  throw Cause.squash(exit.cause);
}

/** A scheduled run has no client that can leave. */
export function runScheduled<A, E>(work: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(work);
}
