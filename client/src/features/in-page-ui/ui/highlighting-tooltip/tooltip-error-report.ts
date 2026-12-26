import { isLoggedDefect } from "@/features/core/utils/selector-write-order";
import type { HighlightingTooltipCore } from "./tooltip-core";

/** Reports a failed highlight action to error tracking and to the user. */
export function reportHighlightError(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  {
    error,
    context,
    message,
    isSameAccount,
  }: {
    error: unknown;
    context: string;
    message: string;
    /** The next account does not see a failure of the previous one. */
    isSameAccount?: () => boolean;
  },
): void {
  if (!isLoggedDefect(error)) {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
  }
  if (isSameAccount?.() === false) return;
  ctx.getInputs().events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message,
  });
}
