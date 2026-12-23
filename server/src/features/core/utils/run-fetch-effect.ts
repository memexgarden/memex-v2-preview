import type { Effect } from "effect";
import { runBoundaryEffect } from "./boundary-effect";

/**
 * Runs work that a `fetch` wrapper does for one call. The signal of the call
 * interrupts the work, and the call then rejects with the abort reason, as
 * `fetch` does.
 */
export async function runFetchEffect<A>(
  work: Effect.Effect<A, unknown>,
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
): Promise<A> {
  const signal =
    init?.signal === undefined && input instanceof Request
      ? input.signal
      : init?.signal;
  try {
    return await runBoundaryEffect(work, signal ? { signal } : undefined);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}
