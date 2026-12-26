import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

const MAX_READS = 10;

/** Waits a short time for the stored content. It ends without an error. */
export function waitForContentEntityVisibility(params: {
  deps: { storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions"> };
  contentEntityId: string;
}): Effect.Effect<void, unknown> {
  const { deps, contentEntityId } = params;
  return Effect.gen(function* () {
    for (let read = 0; read < MAX_READS; read += 1) {
      const exists = yield* attempt(() =>
        deps.storage.pageInteractions.contentEntityExists(contentEntityId),
      );
      if (exists) return;
      yield* Effect.sleep("50 millis");
    }
  });
}
