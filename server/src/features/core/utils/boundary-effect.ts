import { Cause, Effect, Exit, Result } from "effect";

export class RequestCancelledError extends Error {
  readonly httpStatus = 499;

  constructor() {
    super("Request cancelled");
    this.name = "RequestCancelledError";
  }
}

export function unwrapExit<A, E>(
  exit: Exit.Exit<A, E>,
  signal?: AbortSignal,
): A {
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const { cause } = exit;
  if (Cause.hasInterruptsOnly(cause) && signal?.aborted) {
    throw new RequestCancelledError();
  }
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

/**
 * Runs a backend Effect at a Promise-contract boundary (for example a
 * composition root adapting an Effect Logic to an existing Promise interface).
 */
export async function runBoundaryEffect<A, E>(
  work: Effect.Effect<A, E>,
  options?: { signal?: AbortSignal },
): Promise<A> {
  const exit = await Effect.runPromiseExit(work, options);
  return unwrapExit(exit, options?.signal);
}
