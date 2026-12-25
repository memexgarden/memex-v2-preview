import type { SearchFlowOptions } from "./prepare-search-flow";
import type { SearchFlowOutput, SharedSearchExecution } from "./types";

/**
 * Keeps what a shared search hands to its request, because the request that
 * started the search can leave before the search ends.
 */
export function collectSearchEffects(options: SearchFlowOptions) {
  const effects: Omit<SharedSearchExecution, "output"> = {};
  const collecting: SearchFlowOptions = {
    ...options,
    onServerTimings: (timings) => {
      effects.timings = timings;
    },
    onDeferredChunkContexts:
      options.onDeferredChunkContexts &&
      ((chunks) => {
        effects.chunks = chunks;
      }),
    onSearchSessionBuild:
      options.onSearchSessionBuild &&
      ((build) => {
        let task: Promise<void> | undefined;
        effects.afterResponse = () => (task ??= build());
      }),
  };
  return {
    options: collecting,
    toShared: (output: SearchFlowOutput): SharedSearchExecution => ({
      output,
      ...effects,
    }),
  };
}

export function applySharedSearch(
  shared: SharedSearchExecution,
  options: SearchFlowOptions,
): SearchFlowOutput {
  if (shared.afterResponse)
    options.onSearchSessionBuild?.(shared.afterResponse);
  if (shared.chunks) options.onDeferredChunkContexts?.(shared.chunks);
  if (shared.timings) options.onServerTimings?.(shared.timings);
  return shared.output;
}
