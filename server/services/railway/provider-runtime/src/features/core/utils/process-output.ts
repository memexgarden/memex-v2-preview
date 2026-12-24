import { Effect } from "effect";
import type {
  RuntimeOutputLine,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function readProcessOutput<T>(
  handle: RuntimeProcessHandle,
  accept: (output: RuntimeOutputLine) => T | undefined,
): Effect.Effect<T | undefined, unknown> {
  return Effect.gen(function* () {
    const lines = handle.output[Symbol.asyncIterator]();
    while (true) {
      const next = yield* Effect.tryPromise({
        try: () => lines.next(),
        catch: (error) => error,
      });
      if (next.done) return undefined;
      const result = yield* Effect.try({
        try: () => accept(next.value),
        catch: (error) => error,
      });
      if (result !== undefined) return result;
    }
  });
}
