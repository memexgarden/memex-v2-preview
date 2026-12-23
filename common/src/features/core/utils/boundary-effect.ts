import { Cause, Effect, Exit, Result } from "effect";

function unwrapBoundaryExit<A, E>(exit: Exit.Exit<A, E>): A {
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  const defect = Cause.findDefect(exit.cause);
  if (Result.isSuccess(defect)) throw defect.success;
  throw Cause.squash(exit.cause);
}

export async function runBoundaryEffect<A, E>(
  work: Effect.Effect<A, E>,
  options?: { signal?: AbortSignal },
): Promise<A> {
  return unwrapBoundaryExit(await Effect.runPromiseExit(work, options));
}
