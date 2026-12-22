import type {
  CardKeyboardEvent as KeyboardEvent,
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
} from "./shell-event-types";
import { isKeyboardEventFromEditableTarget } from "./utils/keyboard-shortcuts";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardActionHandlers } from "./result-card-action-handlers";

export interface ResultCardShortcutsContext extends Pick<
  ResultCardCore,
  "getInputs" | "setResultCardHovered"
> {
  readonly actions: Pick<
    ResultCardActionHandlers,
    "openNotes" | "runSelectAction"
  >;
}

/** Runs the select and notes shortcuts of a result card once for each press, click or key hold. */
export function createResultCardShortcuts(ctx: ResultCardShortcutsContext) {
  const selectPointerDownHandledRef = { current: false };
  const didRunKeyboardHoverSelectActionRef = { current: false };
  const isKeyboardHoverSelectKeyPressedRef = { current: false };
  const notesPointerDownHandledRef = { current: false };

  const setSelectPointerDownHandled = (value: boolean) => {
    selectPointerDownHandledRef.current = value;
  };

  const setDidRunKeyboardHoverSelectAction = (value: boolean) => {
    didRunKeyboardHoverSelectActionRef.current = value;
  };

  const resetKeyboardHoverSelectShortcut = (): void => {
    setKeyboardHoverSelectKeyPressed(false);
    setDidRunKeyboardHoverSelectAction(false);
  };

  const setKeyboardHoverSelectKeyPressed = (value: boolean) => {
    isKeyboardHoverSelectKeyPressedRef.current = value;
  };

  const setNotesPointerDownHandled = (value: boolean) => {
    notesPointerDownHandledRef.current = value;
  };

  const handleSelectShortcutPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setSelectPointerDownHandled(true);
    ctx.actions.runSelectAction(event);
  };

  const handleSelectShortcutClick = (
    event: MouseEvent<HTMLButtonElement>,
  ): void => {
    event.stopPropagation();
    if (selectPointerDownHandledRef.current) {
      setSelectPointerDownHandled(false);
      return;
    }
    ctx.actions.runSelectAction(event);
  };

  const handleHoverSelectKeyDown = (event: globalThis.KeyboardEvent): void => {
    if (
      event.key.toLowerCase() !== "b" ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.repeat ||
      isKeyboardEventFromEditableTarget(event)
    ) {
      return;
    }
    setKeyboardHoverSelectKeyPressed(true);
    if (ctx.getInputs().isSelected) {
      runKeyboardHoverSelectAction();
    }
  };

  const handleHoverSelectKeyUp = (event: globalThis.KeyboardEvent): void => {
    if (event.key.toLowerCase() === "b") {
      resetKeyboardHoverSelectShortcut();
    }
  };

  const runKeyboardHoverSelectAction = (): void => {
    if (
      ctx.getInputs().effectiveDisableActions ||
      ctx.getInputs().resultActions?.toggleSelection == null ||
      didRunKeyboardHoverSelectActionRef.current
    ) {
      return;
    }
    setDidRunKeyboardHoverSelectAction(true);
    ctx.actions.runSelectAction();
  };

  const handleResultCardMouseEnter = (): void => {
    ctx.setResultCardHovered(true);
    if (!isKeyboardHoverSelectKeyPressedRef.current) {
      return;
    }
    runKeyboardHoverSelectAction();
  };

  const handleNotesShortcutPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    notesReferenceCacheKey: string,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    setNotesPointerDownHandled(true);
    ctx.actions.openNotes({
      entityId: notesReferenceCacheKey,
      showNotes: ctx.getInputs().resultActions?.showNotes,
    });
  };

  const handleNotesShortcutClick = (
    event: MouseEvent<HTMLButtonElement>,
    notesReferenceCacheKey: string,
  ): void => {
    event.stopPropagation();
    if (notesPointerDownHandledRef.current) {
      setNotesPointerDownHandled(false);
      return;
    }
    ctx.actions.openNotes({
      entityId: notesReferenceCacheKey,
      showNotes: ctx.getInputs().resultActions?.showNotes,
    });
  };

  return {
    setDidRunKeyboardHoverSelectAction,
    resetKeyboardHoverSelectShortcut,
    handleSelectShortcutPointerDown,
    handleSelectShortcutClick,
    handleHoverSelectKeyDown,
    handleHoverSelectKeyUp,
    handleResultCardMouseEnter,
    handleNotesShortcutPointerDown,
    handleNotesShortcutClick,
  };
}

export type ResultCardShortcuts = ReturnType<typeof createResultCardShortcuts>;
