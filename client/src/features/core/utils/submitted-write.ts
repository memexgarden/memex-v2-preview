import { Effect, Result } from "effect";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

interface SubmittedWriteDeps {
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
  globalLogic: Pick<ExtUIContextType["globalLogic"], "events" | "state">;
}

/**
 * A write that the user started, with its result. The write and the report of
 * its failure also finish after the view closes, so the message goes to the
 * global events, which stay open. The next account does not get the message.
 */
export function submittedWrite<Value>({
  deps,
  context,
  message,
  isShownInline,
  write,
}: {
  deps: SubmittedWriteDeps;
  context: string;
  /** Leave it out when an error report is enough. */
  message?: string;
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
          if (
            message == null ||
            globalLogic.state.user?.id !== userId ||
            isShownInline?.()
          ) {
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
