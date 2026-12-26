import type { Editor } from "@tiptap/react";
import { TextSelection } from "prosemirror-state";
import { scrollElementIntoLocalContainers } from "@/features/core/utils/focus-element-without-scroll";
import {
  hasFocusElsewhere,
  isUsingOtherText,
} from "@/features/core/utils/has-focus-elsewhere";
import type { MemexEditorLogicProps } from "../types";
import {
  type EditorSelectionRange,
  getDocumentEndCursorPosition,
  isValidSelectionRange,
} from "./editor-selection";
import {
  type EditorContext,
  getCurrentLiveEditor,
  isCurrentLiveEditor,
} from "./live-editor";

function prepareEditorForImperativeFocus(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  editor: Editor,
  force?: boolean,
): boolean {
  if (!isCurrentLiveEditor(context, editor)) {
    return false;
  }

  if (
    context.getInputs().editable &&
    (!editor.isEditable || force) &&
    typeof editor.setEditable === "function"
  ) {
    editor.setEditable(true);
  }

  if (!isCurrentLiveEditor(context, editor)) {
    return false;
  }

  if (force) {
    context.getInputs().onFocus?.();
  }

  return isCurrentLiveEditor(context, editor);
}

function focusCurrentEditorView(
  context: Pick<EditorContext, "getEditor">,
  editor: Editor,
): boolean {
  if (!isCurrentLiveEditor(context, editor)) {
    return false;
  }

  editor.view.focus();
  return isCurrentLiveEditor(context, editor);
}

function setCurrentEditorTextSelection(
  context: Pick<EditorContext, "getEditor">,
  editor: Editor,
  selection: EditorSelectionRange | number,
): boolean {
  if (!isCurrentLiveEditor(context, editor)) {
    return false;
  }

  editor.commands.setTextSelection(selection);
  return isCurrentLiveEditor(context, editor);
}

export function focusEditor(
  context: Pick<
    EditorContext,
    "getEditor" | "getInputs" | "getLastKnownSelection"
  >,
  force?: boolean,
) {
  const editor = getCurrentLiveEditor(context);
  if (!editor || !prepareEditorForImperativeFocus(context, editor, force)) {
    return;
  }

  const selection = resolvePreferredFocusSelection(context, editor);
  if (!focusCurrentEditorView(context, editor)) {
    return;
  }
  if (selection != null) {
    setCurrentEditorTextSelection(context, editor, selection);
  }
}

export function focusEditorWithoutHostScroll(
  context: Pick<
    EditorContext,
    "getEditor" | "getInputs" | "getLastKnownSelection"
  >,
  force?: boolean,
) {
  const editor = getCurrentLiveEditor(context);
  if (!editor || !prepareEditorForImperativeFocus(context, editor, force)) {
    return;
  }

  const selection = resolvePreferredFocusSelection(context, editor);
  if (!focusCurrentEditorView(context, editor)) {
    return;
  }
  if (selection != null) {
    setCurrentEditorTextSelection(context, editor, selection);
  }
  if (!isCurrentLiveEditor(context, editor)) {
    return;
  }
  scrollCurrentSelectionIntoLocalContainers(context, editor);
}

export function focusEditorEndWithoutHostScroll(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  force?: boolean,
) {
  const editor = getCurrentLiveEditor(context);
  if (!editor || !prepareEditorForImperativeFocus(context, editor, force)) {
    return;
  }

  const endPos = getDocumentEndCursorPosition(editor);
  if (!focusCurrentEditorView(context, editor)) {
    return;
  }
  setCurrentEditorTextSelection(context, editor, endPos);
  if (!isCurrentLiveEditor(context, editor)) {
    return;
  }
  scrollCurrentSelectionIntoLocalContainers(context, editor);
}

function scrollCurrentSelectionIntoLocalContainers(
  context: Pick<EditorContext, "getEditor">,
  editor: Editor,
) {
  requestAnimationFrame(() => {
    if (!isCurrentLiveEditor(context, editor)) {
      return;
    }

    const selectionDom = editor.view.domAtPos(editor.state.selection.from);
    const target =
      selectionDom.node instanceof HTMLElement
        ? selectionDom.node
        : selectionDom.node.parentElement;

    scrollElementIntoLocalContainers(target ?? editor.view.dom);
  });
}

function resolvePreferredFocusSelection(
  context: Pick<EditorContext, "getLastKnownSelection">,
  editor: Editor,
): EditorSelectionRange | null {
  const selection = context.getLastKnownSelection();
  return isValidSelectionRange(editor, selection) ? selection : null;
}

/** Whether an editor that is ready takes the focus without being asked. */
export function mayFocusWhenReady(
  inputs: Pick<
    MemexEditorLogicProps,
    "focusWhenReady" | "keepOtherFocus" | "keepTextInUse"
  >,
  editor?: Editor,
): boolean {
  if (!inputs.focusWhenReady) return false;
  if (inputs.keepOtherFocus && hasFocusElsewhere()) return false;
  return !(inputs.keepTextInUse && isUsingOtherText(editor?.view.dom));
}

/** A document that starts with a reference takes the cursor below it. */
export function moveIntoEmptyParagraphAfterReference(editor: Editor) {
  if (!editor.isEditable) return;
  const firstChildName = editor.$doc.content.firstChild?.type.name;
  if (!firstChildName?.startsWith("memex-")) return;
  if (editor.$doc.content.childCount === 1) return;
  const secondChildNode = editor.$doc.content.child(1);
  if (secondChildNode?.content.size !== 0) return;
  const firstChildSize = editor.$doc.content.firstChild?.nodeSize || 0;
  const secondChildPos = 1 + firstChildSize;
  editor.commands.focus();
  editor.commands.setTextSelection(secondChildPos);
  editor.commands.scrollIntoView();
}

/** Takes the focus from the editor. A selected node does not stay selected. */
export function blurEditor(editor: Editor | null) {
  if (editor && !(editor.state.selection instanceof TextSelection)) {
    editor.commands.setTextSelection(editor.state.doc.content.size);
  }
  editor?.commands.blur();
}
