import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

/** Runs a save or fetch of these URLs on content from memex.garden when this server has no social provider of its own. */
export function withMemexGardenContent<T>(
  deps: FunctionHandlerDeps,
  urls: string[],
  run: () => Promise<T>,
): Promise<T> {
  return runBoundaryEffect(
    deps.contentApiWorkflow.memexGardenContent.execute({
      urls,
      signal: deps.request.signal,
      run,
    }),
  );
}
