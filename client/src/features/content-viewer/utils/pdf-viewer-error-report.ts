import type { PdfRendererContext } from "./pdf-renderer-types";

export function reportPdfViewerError(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events">;
  error: unknown;
  operation: string;
  message: string;
}): void {
  params.context.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error: params.error,
    options: { context: params.operation, errorClass: "red" },
  });
  params.context.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: params.message,
  });
}
