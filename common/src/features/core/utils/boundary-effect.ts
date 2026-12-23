import { Cause, Effect, Exit, Result } from "effect";

/**
 * Runs an Effect at a Promise-contract boundary for callers that still use
 * Promise interfaces.
 */
export async function runBoundaryEffect<A, E>(
  work: Effect.Effect<A, E>,
): Promise<A> {
  const exit = await Effect.runPromiseExit(work);
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const { cause } = exit;
  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) {
    throw expected.success;
  }
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) {
    throw defect.success;
  }
  throw Cause.squash(cause);
}
