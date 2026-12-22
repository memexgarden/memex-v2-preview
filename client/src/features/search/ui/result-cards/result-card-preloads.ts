import { preloadResultCardInteractiveModules } from "@/features/core/live/ui/lazy-ui-modules";
import type { ResultCardCore } from "./result-card-core";

export type ResultCardPreloadsContext = Pick<ResultCardCore, "getInputs">;

/** Loads the interactive modules of a result card before the user needs them. */
export function createResultCardPreloads(ctx: ResultCardPreloadsContext) {
  const reportInteractivePreloadError = (
    error: unknown,
    context: string,
  ): void => {
    ctx.getInputs().errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context,
        errorClass: "yellow",
      },
    });
  };

  const preloadInteractiveModules = (): void => {
    preloadResultCardInteractiveModules({
      usesTouchOverlays: ctx.getInputs().usesTouchOverlays,
      includeAnnotationEditor: ctx.getInputs().entity.type === "annotation",
      onError: reportInteractivePreloadError,
    });
  };

  return {
    reportInteractivePreloadError,
    preloadInteractiveModules,
  };
}

export type ResultCardPreloads = ReturnType<typeof createResultCardPreloads>;
