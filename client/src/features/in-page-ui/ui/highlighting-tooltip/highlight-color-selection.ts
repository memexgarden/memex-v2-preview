import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { DEFAULT_HIGHLIGHT_COLORS } from "@app/common/features/users/types";
import {
  getHighlightColorValue,
  toHighlightColorList,
} from "../../utils/highlight-tooltip-settings";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";

type ColorSelectionContext = Pick<
  HighlightingTooltipCore,
  "deps" | "getState" | "setState" | "getConnectionSignal" | "getInputs"
> & {
  createHighlight(props: { color: number }): Promise<void>;
};

/**
 * Rule W: the color change and its failure report finish also after the
 * tooltip closes.
 */
function updateHighlightColorEffect(
  ctx: Pick<
    HighlightingTooltipCore,
    "deps" | "setState" | "getConnectionSignal" | "getInputs"
  >,
  selectorId: string,
  colorId: number,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const signal = ctx.getConnectionSignal();
      const { globalLogic } = ctx.deps;
      const contentEntities = globalLogic.state.contentEntities ?? {};
      const selector = contentEntities[selectorId];

      if (!selector || selector.type !== "selector") {
        return;
      }

      const annotationData =
        globalLogic.plugins.highlightAnchoring.findAnnotationBySelectorId(
          selectorId,
        );
      if (
        !annotationData &&
        selector.selector_type !== "drawing" &&
        selector.selector_type !== "image"
      ) {
        return;
      }

      const updatedSelector = { ...selector, color: colorId };
      const updatedContentEntities = {
        ...contentEntities,
        [selectorId]: updatedSelector,
      };

      globalLogic.replaceContentEntityCache(updatedContentEntities);

      globalLogic.plugins.highlightAnchoring.refreshHighlightColors();
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.pageInteractions.updateSelector({
            selector: updatedSelector,
          }),
        catch: (error) => error,
      });

      if (!signal.aborted) {
        ctx.setState({ isColorPickerOpen: false });
      }
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          reportHighlightError(ctx, {
            error: Cause.squash(cause),
            context: "highlighting-tooltip:change-highlight-color",
            message: "Could not save the highlight color.",
          }),
        ),
      ),
    ),
  );
}

function saveDefaultColorEffect(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  colorId: number,
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.globalLogic.plugins.settings.updateHighlightColorsConfig({
        defaultColor: colorId,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        reportHighlightError(ctx, {
          error: Cause.squash(cause),
          context: "highlighting-tooltip:save-default-color",
          message: "Could not save the default highlight color.",
        }),
      ),
    ),
  );
}

function logColorError(
  ctx: Pick<HighlightingTooltipCore, "deps">,
  error: unknown,
): void {
  ctx.deps.services.logger.error("Error selecting color", { error });
}

function selectHighlightColorEffect(
  ctx: ColorSelectionContext,
  colorId: number,
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const clickedSelectorId = ctx.getState().clickedSelectorId;
      const pendingPdfImageSelectionId =
        ctx.getState().pendingPdfImageSelectionId;
      ctx.setState({ isColorPickerOpen: false });
      if (pendingPdfImageSelectionId) {
        const colorValue = getHighlightColorValue(
          ctx.deps.globalLogic.plugins.settings.state.settings,
          colorId,
        );
        ctx.setState({
          pendingPdfImageSelectionColor: colorId,
        });
        if (colorValue) {
          ctx.getInputs().events.emitDetached({
            type: "pdfImageSelectionColorChanged",
            selectionId: pendingPdfImageSelectionId,
            color: colorId,
            colorValue,
          });
        }
        return;
      }
      if (clickedSelectorId) {
        yield* updateHighlightColorEffect(ctx, clickedSelectorId, colorId);
      } else {
        yield* Effect.tryPromise({
          try: () => ctx.createHighlight({ color: colorId }),
          catch: (error) => error,
        });
        yield* saveDefaultColorEffect(ctx, colorId);
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => logColorError(ctx, Cause.squash(cause))),
      ),
    ),
  );
}

/**
 * Gives the pending PDF image selection or the clicked highlight the colour,
 * or creates a highlight in the colour and makes it the default colour.
 */
export function selectHighlightColor(
  ctx: ColorSelectionContext,
  colorId: number,
): Promise<void> {
  return runBoundaryEffect(selectHighlightColorEffect(ctx, colorId));
}

/** Selects the colour at the index of the colour list, for the 1 to 9 keys. */
export async function selectHighlightColorByIndex(
  ctx: Pick<HighlightingTooltipCore, "deps"> & {
    selectColor(colorId: number): Promise<void>;
  },
  colorIndex: number,
): Promise<void> {
  const settings = ctx.deps.globalLogic.plugins.settings.state.settings;

  const colorsArray = toHighlightColorList(
    settings?.highlightColors?.config?.colors ?? DEFAULT_HIGHLIGHT_COLORS,
  );

  if (colorIndex < 0 || colorIndex >= colorsArray.length) {
    return;
  }

  const selectedColor = colorsArray[colorIndex];
  const colorId = Number(selectedColor.id);

  try {
    await ctx.selectColor(colorId);
  } catch (error) {
    // Rule W: logs the failed colour change also after the tooltip closes.
    ctx.deps.services.logger.error("Error selecting color with number key", {
      error,
    });
  }
}
