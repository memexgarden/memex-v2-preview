import { Cause, Effect, Exit } from "effect";

export async function runSearch<A>(
  work: Effect.Effect<A, unknown>,
  signal: AbortSignal,
  interrupted: A,
): Promise<A> {
  if (signal.aborted) return interrupted;
  const exit = await Effect.runPromiseExit(work, { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  if (signal.aborted && Cause.hasInterruptsOnly(exit.cause)) return interrupted;
  throw Cause.squash(exit.cause);
}
