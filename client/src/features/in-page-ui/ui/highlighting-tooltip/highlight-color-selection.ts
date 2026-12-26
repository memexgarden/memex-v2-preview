import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { DEFAULT_HIGHLIGHT_COLORS } from "@app/common/features/users/types";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { submitSelectorWrite } from "@/features/core/utils/selector-write-order";
import { trackAccount } from "@/features/core/utils/track-account";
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
  createHighlightEffect(props: { color: number }): Effect.Effect<void, unknown>;
};

function colorOf(selector: SelectorEntity): number | undefined {
  return "color" in selector ? selector.color : undefined;
}

function showSelectorColor(
  globalLogic: HighlightingTooltipCore["deps"]["globalLogic"],
  selector: SelectorEntity,
  color: number | undefined,
): void {
  globalLogic.replaceContentEntityCache({
    ...globalLogic.state.contentEntities,
    [selector.id]: { ...selector, color } as SelectorEntity,
  });
  globalLogic.plugins.highlightAnchoring.refreshHighlightColors();
}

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
  const userId = ctx.deps.globalLogic.state.user?.id;
  const isSameAccount = trackAccount(() => ctx.deps.globalLogic.state);
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const signal = ctx.getConnectionSignal();
      const { globalLogic } = ctx.deps;
      const selector = globalLogic.state.contentEntities?.[selectorId];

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

      showSelectorColor(globalLogic, selector, colorId);
      yield* submitSelectorWrite<void, SelectorEntity>({
        globalLogic,
        selectorId,
        userId,
        stored: selector,
        undo: (stored) => {
          const shown = globalLogic.state.contentEntities?.[selectorId];
          if (
            stored &&
            shown?.type === "selector" &&
            colorOf(shown) === colorId
          ) {
            showSelectorColor(globalLogic, shown, colorOf(stored));
          }
        },
        write: ({ writes }) => {
          // A save that ran before this one can have a new place.
          const base =
            writes.rebuilt && writes.stored ? writes.stored : selector;
          const updatedSelector = { ...base, color: colorId } as SelectorEntity;
          return Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.pageInteractions.updateSelector({
                selector: updatedSelector,
                changedFields: ["color"],
                expectedUserId: userId,
              }),
            catch: (error) => error,
          }).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                writes.stored = updatedSelector;
              }),
            ),
          );
        },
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
            isSameAccount,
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
        yield* ctx.createHighlightEffect({ color: colorId });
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
