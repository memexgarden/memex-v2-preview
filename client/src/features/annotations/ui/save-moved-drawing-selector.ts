import { Cause, Effect } from "effect";
import type { DrawingSelectorEntity } from "@app/common/features/page-interactions/types";
import {
  isLoggedDefect,
  submitSelectorWrite,
} from "@/features/core/utils/selector-write-order";
import { trackAccount } from "@/features/core/utils/track-account";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

type SaveMovedDrawingDeps = Pick<
  HighlightAnchoringGlobalLogicPluginDependencies,
  | "services"
  | "updateContentEntity"
  | "errorHandling"
  | "getGlobalState"
  | "writeApp"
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
  isSameAccount: () => boolean,
): void {
  if (!isLoggedDefect(error)) {
    deps.services.logger.error("Failed to persist moved drawing selector", {
      selectorId,
      error,
    });
    deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "annotations:move-drawing", errorClass: "red" },
    });
  }
  if (!isSameAccount()) return;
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
  const { id, drawing, position } = updatedSelector;
  const readShown = () => {
    const shown = deps.getGlobalState().contentEntities[id];
    return shown?.type === "selector" && shown.selector_type === "drawing"
      ? shown
      : null;
  };
  const userId = deps.writeApp.state.user?.id;
  const isSameAccount = trackAccount(() => deps.writeApp.state);
  // The drag has the drawing from its render, which can have an old color.
  const selector = readShown() ?? updatedSelector;
  return Effect.uninterruptible(
    submitSelectorWrite<void, DrawingSelectorEntity>({
      globalLogic: deps.writeApp,
      selectorId: id,
      userId,
      stored: selector,
      write: ({ writes }) => {
        const base = writes.rebuilt && writes.stored ? writes.stored : selector;
        const movedSelector = { ...base, drawing, position };
        return Effect.tryPromise({
          try: () =>
            deps.pageInteractions.updateSelector({
              selector: movedSelector,
              changedFields: ["drawing", "position"],
              expectedUserId: userId,
            }),
          catch: (error) => error,
        }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              writes.stored = movedSelector;
              writes.rebuilt = true;
              const shown = readShown();
              if (signal.aborted || !shown || !isSameAccount()) return;
              deps.updateContentEntity({ ...shown, drawing, position });
            }),
          ),
        );
      },
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          reportMoveFailure(deps, id, Cause.squash(cause), isSameAccount),
        ),
      ),
    ),
  );
}
