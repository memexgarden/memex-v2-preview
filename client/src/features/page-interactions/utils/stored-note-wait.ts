import { Effect, Schedule } from "effect";
import type { OperationContext } from "./operation-context";

/**
 * Ends when the server has stored the note of a receipt. The receipt alone
 * does not mean that: the save can still fail or end after a later one.
 */
export function waitForStoredNote(
  { storage }: Pick<OperationContext["deps"], "storage">,
  processingRequestId: string,
): Effect.Effect<void, unknown> {
  const readStatus = Effect.tryPromise({
    try: () =>
      storage.pageInteractions.getContentProcessingWaitStatus({
        requestId: processingRequestId,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.retry({ times: 4, schedule: Schedule.exponential("1 second") }),
  );
  return Effect.gen(function* () {
    for (;;) {
      const status = yield* readStatus;
      if (!status || status.fetch_status === "failed") {
        return yield* Effect.fail(
          new Error(status?.last_error_message || "The note was not stored."),
        );
      }
      if (["completed", "skipped"].includes(status.fetch_status)) return;
      yield* Effect.sleep("1 second");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: "10 minutes",
      orElse: () =>
        Effect.fail(new Error("The note save has not finished processing.")),
    }),
  );
}
