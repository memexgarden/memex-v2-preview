import type { HighlightingTooltipCore } from "./tooltip-core";

/** Reports a failed highlight action to error tracking and to the user. */
export function reportHighlightError(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  {
    error,
    context,
    message,
  }: {
    error: unknown;
    context: string;
    message: string;
  },
): void {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context, errorClass: "red" },
  });
  ctx.getInputs().events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message,
  });
}
