import { DEFAULT_HIGHLIGHT_COLORS } from "@app/common/features/users/types";
import {
  getHighlightColorValue,
  toHighlightColorList,
} from "../../utils/highlight-tooltip-settings";
import type { HighlightingTooltipCore } from "./tooltip-core";

type ColorSelectionContext = Pick<
  HighlightingTooltipCore,
  "deps" | "getState" | "setState" | "getConnectionSignal" | "getInputs"
> & {
  createHighlight(props: { color: number }): Promise<void>;
};

async function updateHighlightColor(
  ctx: Pick<
    HighlightingTooltipCore,
    "deps" | "setState" | "getConnectionSignal"
  >,
  selectorId: string,
  colorId: number,
): Promise<void> {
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
  await ctx.deps.bgModules.pageInteractions.updateSelector({
    selector: updatedSelector,
  });

  if (!signal.aborted) {
    ctx.setState({ isColorPickerOpen: false });
  }
}

/**
 * Gives the pending PDF image selection or the clicked highlight the colour,
 * or creates a highlight in the colour and makes it the default colour.
 */
export async function selectHighlightColor(
  ctx: ColorSelectionContext,
  colorId: number,
): Promise<void> {
  try {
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
      await updateHighlightColor(ctx, clickedSelectorId, colorId);
    } else {
      await ctx.createHighlight({ color: colorId });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's new default colour is saved also after the tooltip closes.
      await ctx.deps.globalLogic.plugins.settings.updateHighlightColorsConfig({
        defaultColor: colorId,
      });
    }
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's colour change is saved also after the tooltip closes, so its failure is still logged.
    ctx.deps.services.logger.error("Error selecting color", { error });
  }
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
