import { Effect, Result } from "effect";
import type { SearchLogicDeps } from "./search-logic-core";

/**
 * Runs a write that the user started. The write and the report of its failure
 * also finish after the search closes, so the message goes to the global
 * events, which stay open.
 */
export function runSearchWrite<Value>({
  deps,
  context,
  message,
  errorCategory = "red",
  isShownInline,
  write,
  onSuccess,
}: {
  deps: Pick<SearchLogicDeps, "bgModules" | "globalLogic">;
  /** Names the failed action in the error report. */
  context: string;
  message: string;
  errorCategory?: "red" | "yellow";
  /** True while the caller shows the failure itself. */
  isShownInline?: () => boolean;
  write: () => Promise<Value>;
  onSuccess?: (value: Value) => void;
}): Promise<Result.Result<Value, unknown>> {
  return Effect.runPromise(
    Effect.uninterruptible(
      Effect.gen(function* () {
        const written = yield* Effect.result(
          Effect.tryPromise({ try: write, catch: (error) => error }),
        );
        if (Result.isSuccess(written)) {
          onSuccess?.(written.success);
          return written;
        }
        yield* Effect.promise(async () => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error: written.failure,
            options: { context, errorClass: "yellow" },
          });
          if (isShownInline?.()) return;
          deps.globalLogic.events.emitDetached({
            type: "showError",
            errorCategory,
            message,
          });
        });
        return written;
      }),
    ),
  );
}
