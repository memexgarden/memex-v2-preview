import { Cause, Effect } from "effect";
import type { JSONContent } from "@tiptap/core";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import { postMobileHotkeyDiagnostic } from "@/features/core/utils/mobile-hotkey-diagnostics";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { trackAccount } from "@/features/core/utils/track-account";
import { getDefaultHighlightColor } from "../../utils/highlight-tooltip-settings";
import { resolveCurrentContentEntity } from "./contracts";
import type { HighlightHistoryItem } from "./floating-style-types";
import {
  captureFormattedHighlight,
  processFormattedHighlightContentEffect,
} from "./formatted-highlight-content";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";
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

function createAndRenderImmediateHighlight(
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
): Effect.Effect<TextSelectorEntity | null, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const selector = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.globalLogic.plugins.highlightAnchoring.addHighlight(
            range,
            false,
            color,
            formattedContent,
          ),
        catch: (error) => error,
      });
      if (!selector) {
        return null;
      }

      renderImmediateHighlightRange(ctx, selector, range);
      yield* Effect.tryPromise({
        try: async () =>
          ctx.deps.globalLogic.addContentEntitiesToCache([selector]),
        catch: (error) => error,
      });

      return selector;
    }),
  );
}

interface HighlightNote {
  content: JSONContent;
  noteId: string;
  targetId: TextSelectorEntity["target_id"];
}

/** Returns the note that the caller must save, or null when no note is needed. */
function createSelectorEffect(
  ctx: HighlightCreationContext,
  props: CreateHighlightProps,
): Effect.Effect<HighlightNote | null, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const isSameAccount = trackAccount(() => globalLogic.state);
      if (globalLogic.state.pageReadyForStorageOps !== true) {
        postMobileHotkeyDiagnostic({
          stage: "highlight-create-rejected",
          runtimeId: props.diagnosticTraceId ?? "highlight:missing-trace",
          traceId: props.diagnosticTraceId,
          details: { reason: "page-not-ready" },
        });
        return null;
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

      const pendingPdfImageSelectionId =
        ctx.getState().pendingPdfImageSelectionId;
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
        return null;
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
        return null;
      }

      const currentContentEntity = resolveCurrentContentEntity(
        globalLogic.state,
      );
      if (!currentContentEntity) {
        return null;
      }
      if (currentContentEntity.unsaved === true) {
        const isAllowed = globalLogic.isActionAllowed({
          showPricingModal: true,
        });
        if (!isAllowed) {
          return null;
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
        return null;
      }

      const formattedContent = yield* Effect.tryPromise({
        try: () => captureFormattedHighlight(ctx, range),
        catch: (error) => error,
      });

      const selector = props.renderImmediately
        ? yield* createAndRenderImmediateHighlight(ctx, {
            range,
            color,
            formattedContent,
          })
        : yield* Effect.tryPromise({
            try: () =>
              globalLogic.plugins.highlightAnchoring.addHighlight(
                range,
                true,
                color,
                formattedContent,
              ),
            catch: (error) => error,
          });
      if (!selector) {
        return yield* Effect.fail(new Error("Failed to create selector"));
      }

      postMobileHotkeyDiagnostic({
        stage: "highlight-selector-created",
        runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
        traceId: props.diagnosticTraceId,
      });

      yield* processFormattedHighlightContentEffect(
        { ...ctx, userId, isSameAccount },
        formattedContent,
      );
      if (!isSameAccount())
        return yield* Effect.fail(new AccountChangedError());

      yield* Effect.tryPromise({
        try: async () => globalLogic.addContentEntitiesToCache([selector]),
        catch: (error) => error,
      });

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
        return null;
      }

      ctx.setState({ isOpen: false, clickedSelectorId: null });

      if (openEditor) {
        requestSelectorReferenceAdd(ctx, {
          selectorId,
          routing: "new-note",
        });
        return null;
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

      const noteId = yield* Effect.tryPromise({
        try: () => globalLogic.generateContentId("annotation"),
        catch: (error) => error,
      });
      if (!isSameAccount())
        return yield* Effect.fail(new AccountChangedError());
      if (!noteId) {
        return null;
      }

      ctx.recordHighlight({
        noteId,
        selectorId,
        timestamp: Date.now(),
      });

      return { content, noteId, targetId: selector.target_id };
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          reportHighlightError(ctx, {
            error: Cause.squash(cause),
            context: "highlighting-tooltip:create-highlight",
            message: "Could not save the highlight.",
          }),
        ),
      ),
    ),
  );
}

/**
 * Creates a highlight for the pending PDF image selection, the clicked
 * highlight or the text selection, and saves a note that references it.
 * Rule W: the highlight, its cache entry, its note and a failure report finish
 * also after the tooltip closes. With openEditor or addToActiveEditor an editor
 * gets the highlight reference and saves the note.
 */
export function createTooltipHighlightEffect(
  ctx: HighlightCreationContext,
  props: CreateHighlightProps,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const note = yield* createSelectorEffect(ctx, props);
      if (!note) return;

      postMobileHotkeyDiagnostic({
        stage: "annotation-save-started",
        runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
        traceId: props.diagnosticTraceId,
      });
      // saveNoteToPage reports its own failure.
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.globalLogic.saveNoteToPage(
            note.content,
            note.targetId,
            note.noteId,
            false,
          ),
        catch: (error) => error,
      });
      postMobileHotkeyDiagnostic({
        stage: "annotation-save-completed",
        runtimeId: props.diagnosticTraceId ?? "highlight:overlay",
        traceId: props.diagnosticTraceId,
      });
    }),
  );
}
