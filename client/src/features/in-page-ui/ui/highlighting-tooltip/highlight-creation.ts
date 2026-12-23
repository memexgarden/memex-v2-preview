import type { JSONContent } from "@tiptap/core";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import { postMobileHotkeyDiagnostic } from "@/features/core/utils/mobile-hotkey-diagnostics";
import { getDefaultHighlightColor } from "../../utils/highlight-tooltip-settings";
import { resolveCurrentContentEntity } from "./contracts";
import type { HighlightHistoryItem } from "./floating-style-types";
import {
  captureFormattedHighlight,
  processFormattedHighlightContent,
} from "./formatted-highlight-content";
import type { HighlightingTooltipCore } from "./tooltip-core";
import {
  maybeCompleteOnboardingWebHighlight,
  requestSelectorReferenceAdd,
} from "./tooltip-requests";

export type CreateHighlightProps = {
  color?: number;
  openEditor?: boolean;
  addToActiveEditor?: boolean;
  range?: Range;
  renderImmediately?: boolean;
  diagnosticTraceId?: string;
};

type HighlightCreationContext = Pick<
  HighlightingTooltipCore,
  | "deps"
  | "getState"
  | "setState"
  | "getInputs"
  | "getOwnerDocument"
  | "getOwnerWindow"
> & {
  recordHighlight(item: HighlightHistoryItem): void;
};

function renderImmediateHighlightRange(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  selector: TextSelectorEntity,
  range: Range,
): void {
  const { highlightAnchoring } = ctx.deps.globalLogic.plugins;
  const renderedHighlights = highlightAnchoring.state.renderedHighlights;
  const existingHighlights = renderedHighlights.get(selector.id) ?? [];
  if (existingHighlights.length > 0) {
    ctx.deps.services.annotations.removeHighlights(existingHighlights);
  }

  const colorValue = highlightAnchoring.resolveSelectorColor(selector);
  if (!colorValue) {
    return;
  }

  const highlights = ctx.deps.services.annotations.renderHighlightRange(
    selector.id,
    colorValue,
    range,
    {
      onPostClick: () => {
        ctx.getInputs().events.emitDetached({
          type: "highlightClicked",
          contentId: selector.id,
        });
      },
    },
  );
  const nextRenderedHighlights = new Map(renderedHighlights);
  nextRenderedHighlights.set(selector.id, highlights);
  highlightAnchoring.setRenderedHighlights(nextRenderedHighlights);
}

async function createAndRenderImmediateHighlight(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  {
    range,
    color,
    formattedContent,
  }: {
    range: Range;
    color: number;
    formattedContent: JSONContent;
  },
): Promise<TextSelectorEntity | null> {
  const selector =
    await ctx.deps.globalLogic.plugins.highlightAnchoring.addHighlight(
      range,
      false,
      color,
      formattedContent,
    );
  if (!selector) {
    return null;
  }

  renderImmediateHighlightRange(ctx, selector, range);
  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's highlight is saved also after the tooltip closes, so the global cache still gets it.
  ctx.deps.globalLogic.addContentEntitiesToCache([selector]);

  return selector;
}

/**
 * Creates a highlight for the pending PDF image selection, the clicked
 * highlight or the text selection, and saves a note that references it.
 */
export async function createTooltipHighlight(
  ctx: HighlightCreationContext,
  props: CreateHighlightProps,
): Promise<void> {
  const { globalLogic } = ctx.deps;
  if (globalLogic.state.pageReadyForStorageOps !== true) {
    postMobileHotkeyDiagnostic({
      stage: "highlight-create-rejected",
      runtimeId: props.diagnosticTraceId ?? "highlight:missing-trace",
      traceId: props.diagnosticTraceId,
      details: { reason: "page-not-ready" },
    });
    return;
  }

  postMobileHotkeyDiagnostic({
    stage: "highlight-create-started",
    runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
    traceId: props.diagnosticTraceId,
    details: {
      hasExplicitRange: props.range != null,
      renderImmediately: props.renderImmediately === true,
    },
  });

  const pendingPdfImageSelectionId = ctx.getState().pendingPdfImageSelectionId;
  if (pendingPdfImageSelectionId) {
    const defaultColor = getDefaultHighlightColor(
      globalLogic.plugins.settings.state.settings,
    );
    const {
      color = props.color ??
        ctx.getState().pendingPdfImageSelectionColor ??
        defaultColor,
      openEditor = false,
      addToActiveEditor = false,
    } = props;
    ctx.getInputs().events.emitDetached({
      type: "pdfImageSelectionCreateRequested",
      selectionId: pendingPdfImageSelectionId,
      color,
      openEditor,
      addToActiveEditor,
    });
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
  if (clickedSelectorId && (props.addToActiveEditor || props.openEditor)) {
    ctx.setState({
      isOpen: false,
      clickedSelectorId: null,
    });
    requestSelectorReferenceAdd(ctx, {
      selectorId: clickedSelectorId,
      routing: props.addToActiveEditor ? "last-active-editor" : "new-note",
    });
    return;
  }

  const currentContentEntity = resolveCurrentContentEntity(globalLogic.state);
  if (!currentContentEntity) {
    return;
  }
  if (currentContentEntity.unsaved === true) {
    const isAllowed = globalLogic.isActionAllowed({
      showPricingModal: true,
    });
    if (!isAllowed) {
      return;
    }
  }

  const defaultColor = getDefaultHighlightColor(
    globalLogic.plugins.settings.state.settings,
  );
  const {
    color = defaultColor,
    openEditor = false,
    addToActiveEditor = false,
  } = props;
  const selection = ctx.getOwnerWindow().getSelection();
  const range =
    props.range ??
    (selection && selection.rangeCount > 0 && !selection.isCollapsed
      ? selection.getRangeAt(0)
      : ctx.getState().selectionRange);

  if (!range || range.collapsed) {
    postMobileHotkeyDiagnostic({
      stage: "highlight-create-rejected",
      runtimeId: props.diagnosticTraceId ?? "highlight:missing-trace",
      traceId: props.diagnosticTraceId,
      details: { reason: "no-selection" },
    });
    return;
  }

  const formattedContent = await captureFormattedHighlight(ctx, range);

  // Rule W: the user's highlight and its cache entry are saved also after the
  // tooltip closes. Then an editor gets the highlight reference, or, without
  // openEditor and addToActiveEditor, the note is saved here.
  const selector = props.renderImmediately
    ? await createAndRenderImmediateHighlight(ctx, {
        range,
        color,
        formattedContent,
      })
    : await globalLogic.plugins.highlightAnchoring.addHighlight(
        range,
        true,
        color,
        formattedContent,
      );
  if (!selector) {
    throw new Error("Failed to create selector");
  }

  postMobileHotkeyDiagnostic({
    stage: "highlight-selector-created",
    runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
    traceId: props.diagnosticTraceId,
  });

  await processFormattedHighlightContent(ctx, formattedContent);

  if (selector) {
    globalLogic.addContentEntitiesToCache([selector]);
  }

  if (selection) {
    selection.removeAllRanges();
  }

  maybeCompleteOnboardingWebHighlight(ctx);

  const selectorId = selector.id;

  if (addToActiveEditor) {
    ctx.setState({ isOpen: false, clickedSelectorId: null });
    requestSelectorReferenceAdd(ctx, {
      selectorId,
      routing: "last-active-editor",
    });
    return;
  }

  ctx.setState({ isOpen: false, clickedSelectorId: null });

  if (openEditor) {
    requestSelectorReferenceAdd(ctx, {
      selectorId,
      routing: "new-note",
    });
    return;
  }

  const content = {
    type: "doc",
    content: [
      {
        type: "memex-reference",
        attrs: {
          contentId: selectorId,
        },
      },
    ],
  };

  const noteId = await globalLogic.generateContentId("annotation");
  if (!noteId) {
    return;
  }

  ctx.recordHighlight({
    noteId,
    selectorId,
    timestamp: Date.now(),
  });

  postMobileHotkeyDiagnostic({
    stage: "annotation-save-started",
    runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
    traceId: props.diagnosticTraceId,
  });
  await globalLogic.saveNoteToPage(content, selector.target_id, noteId, false);
  postMobileHotkeyDiagnostic({
    stage: "annotation-save-completed",
    runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
    traceId: props.diagnosticTraceId,
  });
}
