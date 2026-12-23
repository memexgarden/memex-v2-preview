import { getSelectorEntitiesFromContentEntities } from "@app/common/features/core/utils/content/content-entity-utils";
import { getDefaultHighlightColor } from "../../utils/highlight-tooltip-settings";
import type { AskAISource, HighlightingTooltipCore } from "./tooltip-core";
import {
  getPreferredAiEditorId,
  maybeCompleteOnboardingWebAskAIFromTooltip,
} from "./tooltip-requests";

/**
 * Opens the AI chat with a reference to the pending PDF image selection, the
 * clicked highlight or the text selection.
 */
export async function askAIAboutSelection(
  ctx: Pick<
    HighlightingTooltipCore,
    | "deps"
    | "getState"
    | "setState"
    | "getSignal"
    | "getInputs"
    | "getOwnerWindow"
  >,
  params: { source?: AskAISource },
): Promise<void> {
  const { globalLogic } = ctx.deps;
  const { events } = ctx.getInputs();
  if (globalLogic.state.pageReadyForStorageOps !== true) {
    return;
  }

  const pendingPdfImageSelectionId = ctx.getState().pendingPdfImageSelectionId;
  if (pendingPdfImageSelectionId) {
    events.emitDetached({
      type: "pdfImageSelectionCreateRequested",
      selectionId: pendingPdfImageSelectionId,
      color:
        ctx.getState().pendingPdfImageSelectionColor ??
        getDefaultHighlightColor(globalLogic.plugins.settings.state.settings),
      addToAi: true,
      aiEditorId: getPreferredAiEditorId(ctx),
    });
    maybeCompleteOnboardingWebAskAIFromTooltip(ctx, params.source);
    ctx.setState({
      isOpen: false,
      selectionRange: null,
      clickedSelectorId: null,
      canDeleteClickedSelector: false,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
    });
    return;
  }

  const clickedSelectorId = ctx.getState().clickedSelectorId;
  if (clickedSelectorId) {
    const selectorEntities = getSelectorEntitiesFromContentEntities(
      globalLogic.state.contentEntities ?? {},
    );
    const selector = selectorEntities[clickedSelectorId];
    if (selector) {
      events.emitDetached({
        type: "sidebarOpen",
        tab: "summarize",
        initEditor: {
          editorId: getPreferredAiEditorId(ctx),
          "memex-reference": {
            contentId: selector.id,
          },
        },
      });

      maybeCompleteOnboardingWebAskAIFromTooltip(ctx, params.source);
      ctx.setState({ isOpen: false, clickedSelectorId: null });
      return;
    }
  }

  const selection = ctx.getOwnerWindow().getSelection();
  const range =
    selection && selection.rangeCount > 0 && !selection.isCollapsed
      ? selection.getRangeAt(0)
      : ctx.getState().selectionRange;

  if (!range || range.collapsed) {
    return;
  }

  const signal = ctx.getSignal();
  const selector = await globalLogic.plugins.highlightAnchoring.addHighlight(
    range,
    false,
  );
  if (signal.aborted) {
    return;
  }
  if (!selector) {
    return;
  }
  globalLogic.addContentEntitiesToCache([{ ...selector, unsaved: true }]);

  ctx.getInputs().events.emitDetached({
    type: "sidebarOpen",
    tab: "summarize",
    initEditor: {
      editorId: getPreferredAiEditorId(ctx),
      "memex-reference": {
        contentId: selector.id,
      },
    },
  });

  maybeCompleteOnboardingWebAskAIFromTooltip(ctx, params.source);

  if (selection) {
    selection.removeAllRanges();
  }
  ctx.setState({ isOpen: false, clickedSelectorId: null });
}
