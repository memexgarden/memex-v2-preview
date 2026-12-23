import { Effect, Result } from "effect";
import type { SearchLogicDeps } from "./search-logic-core";

/**
 * A write that the user started, with its result. The write and the report of
 * its failure also finish after the search closes, so the message goes to the
 * global events, which stay open.
 */
export function searchWrite<Value>({
  deps,
  context,
  message,
  errorCategory = "red",
  isShownInline,
  write,
}: {
  deps: Pick<SearchLogicDeps, "bgModules" | "globalLogic">;
  /** Names the failed action in the error report. */
  context: string;
  message: string;
  errorCategory?: "red" | "yellow";
  /** True while the caller shows the failure itself. */
  isShownInline?: () => boolean;
  write: Effect.Effect<Value, unknown>;
}): Effect.Effect<Result.Result<Value, unknown>> {
  return write.pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context, errorClass: "yellow" },
        });
        if (isShownInline?.()) return;
        deps.globalLogic.events.emitDetached({
          type: "showError",
          errorCategory,
          message,
        });
      }),
    ),
    Effect.result,
    Effect.uninterruptible,
  );
}
