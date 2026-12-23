import { Cause, Effect, Exit } from "effect";

// Keep the public RPC rejection and the driver's structured error intact.
export async function runRpcRead<A, E>(
  read: Effect.Effect<A, E>,
  signal: AbortSignal,
): Promise<A> {
  signal.throwIfAborted();
  const exit = await Effect.runPromiseExit(read, { signal });
  signal.throwIfAborted();
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
  return exit.value;
}
