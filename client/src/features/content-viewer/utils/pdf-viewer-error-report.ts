import { TaskExitError } from "@app/common/features/core/logic/logic-task";
import type { PdfRendererContext } from "./pdf-renderer-types";

/** Whether the queue of the highlight writes already logged this defect. */
export function isLoggedDefect(error: unknown): boolean {
  return (
    error instanceof TaskExitError &&
    error.outcome.kind === "defect" &&
    error.outcome.reported
  );
}

export function reportPdfViewerError(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events">;
  error: unknown;
  operation: string;
  message: string;
  /** The next account does not see a failure of the previous one. */
  isSameAccount?: () => boolean;
}): void {
  if (!isLoggedDefect(params.error)) {
    params.context.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error: params.error,
      options: { context: params.operation, errorClass: "red" },
    });
  }
  if (params.isSameAccount?.() === false) return;
  params.context.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: params.message,
  });
}
