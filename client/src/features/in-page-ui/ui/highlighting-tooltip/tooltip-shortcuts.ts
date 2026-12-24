import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { isInsideEditor } from "@/features/core/utils/editor-detection";
import { postMobileHotkeyDiagnostic } from "@/features/core/utils/mobile-hotkey-diagnostics";
import {
  getShortcutPrimaryModifier,
  normalizeModifierKey,
} from "../../utils/highlight-tooltip-settings";
import type { CreateHighlightProps } from "./highlight-creation";
import type { AskAISource, HighlightingTooltipCore } from "./tooltip-core";
import { getLiveTextSelectionRange } from "./tooltip-visibility";

type TooltipShortcutsContext = Pick<
  HighlightingTooltipCore,
  | "deps"
  | "getState"
  | "setState"
  | "getInputs"
  | "getOwnerDocument"
  | "getOwnerWindow"
> & {
  getDiagnosticRuntimeId(): string;
  toggleTooltipSettingEffect(): Effect.Effect<void>;
  closeTooltip(shiftKey: boolean): void;
  closeTooltipByEscape(): void;
  deleteHighlight(): Promise<void>;
  hasUndoHistory(): boolean;
  handleUndo(): void;
  handleRedo(): void;
  selectColorByIndex(colorIndex: number): Promise<void>;
  createHighlightEffect(
    props: CreateHighlightProps,
  ): Effect.Effect<void, unknown>;
  askAIEffect(params: { source?: AskAISource }): Effect.Effect<void>;
  openSearchWithSelection(): void;
};

/**
 * The keyboard shortcuts of the tooltip. It owns the pressed modifier keys and
 * the shortcuts that wait for a second press without a selection.
 */
export function createTooltipShortcuts(ctx: TooltipShortcutsContext) {
  const pressedModifierKeys = new Set<string>();
  let pendingNoSelectionHighlightShortcut: {
    modifierKey: string;
  } | null = null;
  let pendingNoSelectionAnnotationShortcut: {
    modifierKey: string;
  } | null = null;

  const getSettings = () =>
    ctx.deps.globalLogic.plugins.settings.state.settings;

  const trackModifierKeys = (event: KeyboardEvent): void => {
    if (event.altKey) {
      pressedModifierKeys.add("alt");
    }
    if (event.ctrlKey) {
      pressedModifierKeys.add("ctrl");
    }
    if (event.metaKey) {
      pressedModifierKeys.add("meta");
    }
    if (event.shiftKey) {
      pressedModifierKeys.add("shift");
    }
  };

  const toggleAutoHighlightMode = () => {
    const nextIsAutoHighlightActive = !ctx.getState().isAutoHighlightActive;
    pendingNoSelectionHighlightShortcut = null;
    ctx.setState({
      isAutoHighlightActive: nextIsAutoHighlightActive,
      isOpen: nextIsAutoHighlightActive,
      selectionRange: ctx.getState().selectionRange,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
      isMoreMenuOpen: false,
    });
    ctx.getInputs().events.emitDetached({
      type: "autoHighlightModeChanged",
      isActive: nextIsAutoHighlightActive,
    });
  };

  const toggleShowOnlyMyNotes = () => {
    const nextShowOnlyMyNotes = !ctx.getState().showOnlyMyNotes;
    pendingNoSelectionAnnotationShortcut = null;
    ctx.setState({
      showOnlyMyNotes: nextShowOnlyMyNotes,
      isMoreMenuOpen: false,
    });
    ctx.getInputs().events.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: nextShowOnlyMyNotes,
    });
  };

  const handleNoSelectionHighlightShortcut = (): Effect.Effect<void> =>
    Effect.suspend(() => {
      const modifierKey = getShortcutPrimaryModifier(
        getSettings(),
        "createHighlight",
      );
      if (!modifierKey || !pressedModifierKeys.has(modifierKey)) {
        return ctx.toggleTooltipSettingEffect();
      }

      if (pendingNoSelectionHighlightShortcut?.modifierKey === modifierKey) {
        toggleAutoHighlightMode();
        return Effect.void;
      }

      pendingNoSelectionHighlightShortcut = { modifierKey };
      return Effect.void;
    });

  const handleNoSelectionAnnotationShortcut = (): void => {
    const modifierKey = getShortcutPrimaryModifier(
      getSettings(),
      "createAnnotation",
    );
    if (!modifierKey || !pressedModifierKeys.has(modifierKey)) {
      return;
    }

    if (pendingNoSelectionAnnotationShortcut?.modifierKey === modifierKey) {
      toggleShowOnlyMyNotes();
      return;
    }

    pendingNoSelectionAnnotationShortcut = { modifierKey };
  };

  const hasNoSelection = () =>
    !ctx.getState().pendingPdfImageSelectionId &&
    !getLiveTextSelectionRange(ctx.getOwnerWindow());

  /** A failed highlight already reported itself, and no caller handles one. */
  const createHighlightFromShortcut = (
    props: CreateHighlightProps,
  ): Effect.Effect<void> =>
    ctx.createHighlightEffect(props).pipe(Effect.catchCause(() => Effect.void));

  const runShortcutEffect = (event: {
    shortcutId: string;
    diagnosticTraceId?: string;
  }): Effect.Effect<void> =>
    Effect.gen(function* () {
      const { shortcutId, diagnosticTraceId } = event;
      postMobileHotkeyDiagnostic({
        stage: "tooltip-event-received",
        runtimeId: ctx.getDiagnosticRuntimeId(),
        traceId: diagnosticTraceId,
        shortcutId,
      });
      if (ctx.deps.globalLogic.state.pageReadyForStorageOps !== true) {
        return;
      }

      switch (shortcutId) {
        case "createHighlight":
          yield* hasNoSelection()
            ? handleNoSelectionHighlightShortcut()
            : createHighlightFromShortcut({ diagnosticTraceId });
          break;
        case "createAnnotation":
          if (hasNoSelection()) {
            handleNoSelectionAnnotationShortcut();
            return;
          }
          yield* createHighlightFromShortcut({
            openEditor: true,
            diagnosticTraceId,
          });
          break;
        case "askAI":
        case "askAi":
          yield* ctx.askAIEffect({ source: "shortcut" });
          break;
        case "search":
          ctx.openSearchWithSelection();
          break;
      }
    });

  return {
    toggleAutoHighlightMode,
    toggleShowOnlyMyNotes,
    handleModifierKeyUp: (event: KeyboardEvent): void => {
      const modifierKey = normalizeModifierKey(event.key);
      if (
        modifierKey !== "alt" &&
        modifierKey !== "ctrl" &&
        modifierKey !== "meta" &&
        modifierKey !== "shift"
      ) {
        return;
      }

      pressedModifierKeys.delete(modifierKey);
      if (pendingNoSelectionAnnotationShortcut?.modifierKey === modifierKey) {
        pendingNoSelectionAnnotationShortcut = null;
      }
      if (pendingNoSelectionHighlightShortcut?.modifierKey !== modifierKey) {
        return;
      }

      pendingNoSelectionHighlightShortcut = null;
      void runBoundaryEffect(ctx.toggleTooltipSettingEffect());
    },
    handleKeyboardShortcut: (event: KeyboardEvent) => {
      trackModifierKeys(event);

      if (isInsideEditor(event, ctx.getOwnerDocument())) {
        return;
      }

      const state = ctx.getState();
      const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
      const isMeta = isMac ? event.metaKey : event.ctrlKey;
      const isShift = event.shiftKey;

      if (
        event.key === "Escape" &&
        !isMeta &&
        !event.altKey &&
        !event.ctrlKey
      ) {
        if (state.isOpen || state.isMoreMenuOpen) {
          event.preventDefault();
          event.stopPropagation();
          if (isShift) {
            ctx.closeTooltip(false);
          } else {
            ctx.closeTooltipByEscape();
          }
        }
        return;
      }

      if (
        event.key === "Backspace" &&
        !isMeta &&
        !isShift &&
        !event.altKey &&
        state.clickedSelectorId &&
        state.canDeleteClickedSelector
      ) {
        event.preventDefault();
        event.stopPropagation();
        void ctx.deleteHighlight();
        return;
      }

      const isZ = event.key === "z" || event.code === "KeyZ";
      if (isMeta && isZ && !isShift && ctx.hasUndoHistory()) {
        event.preventDefault();
        event.stopPropagation();
        ctx.handleUndo();
        return;
      }

      if (isMeta && isZ && isShift && state.pendingDeletes.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        ctx.handleRedo();
        return;
      }

      // With the tooltip open, 1-9 select a color for a clicked highlight
      // or a text selection without a pending PDF image selection.
      if (
        !isMeta &&
        !isShift &&
        event.key >= "1" &&
        event.key <= "9" &&
        state.isOpen &&
        ((state.selectionRange != null &&
          state.pendingPdfImageSelectionId == null) ||
          state.clickedSelectorId != null)
      ) {
        event.preventDefault();
        event.stopPropagation();
        const colorIndex = parseInt(event.key, 10) - 1;
        void ctx.selectColorByIndex(colorIndex);
        return;
      }
    },
    handleShortcutTriggered: (event: {
      shortcutId: string;
      diagnosticTraceId?: string;
    }): Promise<void> => runBoundaryEffect(runShortcutEffect(event)),
  };
}
