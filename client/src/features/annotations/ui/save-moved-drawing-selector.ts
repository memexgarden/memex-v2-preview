import { Cause, Effect } from "effect";
import type { DrawingSelectorEntity } from "@app/common/features/page-interactions/types";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

type SaveMovedDrawingDeps = Pick<
  HighlightAnchoringGlobalLogicPluginDependencies,
  "services" | "updateContentEntity" | "errorHandling"
> & {
  events: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["events"],
    "emitDetached"
  >;
  pageInteractions: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["pageInteractions"],
    "updateSelector"
  >;
};

function reportMoveFailure(
  deps: SaveMovedDrawingDeps,
  selectorId: string,
  error: unknown,
): void {
  deps.services.logger.error("Failed to persist moved drawing selector", {
    selectorId,
    error,
  });
  deps.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context: "annotations:move-drawing", errorClass: "red" },
  });
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: "Failed to move drawing. Please try again.",
  });
}

/**
 * Saves the new place of a drawing. Fails when the save fails.
 * Rule W: the save and its failure report finish also after the plugin closes.
 */
export function saveMovedDrawingSelectorEffect({
  deps,
  signal,
  updatedSelector,
}: {
  deps: SaveMovedDrawingDeps;
  signal: AbortSignal;
  updatedSelector: DrawingSelectorEntity;
}): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          deps.pageInteractions.updateSelector({ selector: updatedSelector }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      deps.updateContentEntity(updatedSelector);
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          reportMoveFailure(deps, updatedSelector.id, Cause.squash(cause)),
        ),
      ),
    ),
  );
}
