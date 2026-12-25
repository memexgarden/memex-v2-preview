import { Effect } from "effect";

/**
 * Runs an Effect as a Promise. Only the HTTP server and the fixture script do
 * this; all other modules of the worker return Effects. The boundary of the
 * main server is TypeScript, which these plain JavaScript files cannot import.
 */
export function runBoundaryEffect(work, options) {
  return Effect.runPromise(work, options);
}
