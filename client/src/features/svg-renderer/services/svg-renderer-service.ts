import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { SvgRendererServiceInterface } from "./types";

export class SvgRendererService implements SvgRendererServiceInterface {
  fetchSvg(url: string, owner: AbortSignal): Effect.Effect<string, unknown> {
    return Effect.gen(function* () {
      if (owner.aborted) return yield* Effect.fail(owner.reason);
      const signal = combineSignals(owner, yield* Effect.abortSignal);
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(url, { signal }).then((response) => {
            // A transport can deliver headers after the waiting fiber has gone.
            if (signal.aborted || !response.ok) {
              void response.body?.cancel().catch(() => undefined);
              signal.throwIfAborted();
            }
            return response;
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Failed to load SVG: ${response.statusText}`),
        );
      }
      const svg = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      return svg;
    }).pipe(Effect.scoped);
  }
}
