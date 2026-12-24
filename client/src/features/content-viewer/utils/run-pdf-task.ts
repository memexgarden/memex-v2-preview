import {
  PdfErrorCode,
  type PdfErrorReason,
  type Task,
  TaskRejectedError,
} from "@embedpdf/models";
import { Effect } from "effect";

/** Waits for a task of the PDF engine. An interrupted wait also stops the task. */
export function runPdfTask<A, P>(
  start: () => Pick<Task<A, PdfErrorReason, P>, "abort" | "wait">,
): Effect.Effect<A, unknown> {
  return Effect.try({ try: start, catch: (error) => error }).pipe(
    Effect.flatMap((task) =>
      Effect.callback<A, unknown>((resume) => {
        task.wait(
          (value) => resume(Effect.succeed(value)),
          ({ reason }) => resume(Effect.fail(new TaskRejectedError(reason))),
        );
        return Effect.sync(() =>
          task.abort({
            code: PdfErrorCode.Cancelled,
            message: "The viewer no longer needs this result",
          }),
        );
      }),
    ),
  );
}
