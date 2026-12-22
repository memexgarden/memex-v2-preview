import { Effect } from "effect";
import { RequestCancelledError, unwrapExit } from "../utils/boundary-effect";

/**
 * Runs a backend Effect for a cloud function handler, aborting on caller
 * disconnect and mapping that cancellation to HTTP 499.
 */
export async function runHandlerEffect<A, E>(
  work: Effect.Effect<A, E>,
  request?: Pick<Request, "signal">,
): Promise<A> {
  const signal = request?.signal;
  if (signal?.aborted) {
    throw new RequestCancelledError();
  }
  const exit = await Effect.runPromiseExit(
    work,
    signal ? { signal } : undefined,
  );
  return unwrapExit(exit, signal);
}
