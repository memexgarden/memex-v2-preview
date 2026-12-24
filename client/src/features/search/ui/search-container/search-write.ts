import { Effect, Result } from "effect";
import type { SearchLogicDeps } from "./search-logic-core";

/**
 * A write that the user started, with its result. The write and the report of
 * its failure also finish after the search closes, so the message goes to the
 * global events, which stay open. The next account does not get the message.
 */
export function searchWrite<Value>({
  deps,
  context,
  message,
  isShownInline,
  write,
}: {
  deps: Pick<SearchLogicDeps, "bgModules" | "globalLogic">;
  /** Names the failed action in the error report. */
  context: string;
  message: string;
  /** True while the caller shows the failure itself. */
  isShownInline?: () => boolean;
  write: Effect.Effect<Value, unknown>;
}): Effect.Effect<Result.Result<Value, unknown>> {
  return Effect.suspend(() => {
    const { bgModules, globalLogic } = deps;
    const userId = globalLogic.state.user?.id;
    return write.pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context, errorClass: "yellow" },
          });
          if (globalLogic.state.user?.id !== userId || isShownInline?.()) {
            return;
          }
          globalLogic.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message,
          });
        }),
      ),
      Effect.result,
    );
  }).pipe(Effect.uninterruptible);
}
