import { Effect } from "effect";

/**
 * Promise boundary of the worker, for the HTTP server and the fixture script.
 * A plain `node --check` file cannot import the TypeScript one of the server.
 */
export function runBoundaryEffect(work, options) {
  return Effect.runPromise(work, options);
}
