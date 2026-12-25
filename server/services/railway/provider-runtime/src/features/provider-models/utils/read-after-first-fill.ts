import { Effect } from "effect";
import { ModelCatalogPendingError } from "./model-catalog-pending-error";

const FIRST_FILL_LIMIT = "10 seconds";
const READ_AGAIN_AFTER = "500 millis";

/**
 * Repeats a read of the shared model list for a short time while the list has
 * no available model that supports tools. The backend fills the list in the
 * background when someone saves the first OpenRouter key. A list with such a
 * model gives its answer at once.
 */
export function readAfterFirstFill<Value>(params: {
  read: Effect.Effect<Value | undefined, unknown>;
  isFilled: Effect.Effect<boolean, unknown>;
}): Effect.Effect<Value | undefined, unknown> {
  return Effect.gen(function* () {
    while (true) {
      // Read this first: the fill can end between the two reads.
      const isFilled = yield* params.isFilled;
      const value = yield* params.read;
      if (value !== undefined || isFilled) return value;
      yield* Effect.sleep(READ_AGAIN_AFTER);
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: FIRST_FILL_LIMIT,
      orElse: () => Effect.fail(new ModelCatalogPendingError()),
    }),
  );
}
