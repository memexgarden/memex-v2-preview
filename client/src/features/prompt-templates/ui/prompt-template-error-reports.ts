import { toastManager } from "@/features/core/ui/coss/toast";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

export function showMirrorRefreshError(): void {
  toastManager.add({
    type: "error",
    title: "Change saved. Could not refresh the local prompt templates.",
  });
}

/**
 * Reports a failure to the error system, and with a title also to the user.
 * After cleanup, only the report is due.
 */
export function reportTemplateError(
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">,
  params: {
    operation: string;
    title?: string;
    error: unknown;
    signal: AbortSignal;
  },
): void {
  bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error: params.error,
    options: {
      context: `prompt-templates:${params.operation}`,
      errorClass: "yellow",
    },
  });
  if (!params.signal.aborted && params.title) {
    toastManager.add({ type: "error", title: params.title });
  }
}
