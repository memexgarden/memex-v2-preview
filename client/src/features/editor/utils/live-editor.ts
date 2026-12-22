import type { Content, Editor } from "@tiptap/react";
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { MemexEditorDependencies, MemexEditorLogicProps } from "../types";
import {
  type EditorSelectionRange,
  getDocumentEndSelection,
  isValidSelectionRange,
} from "./editor-selection";

/**
 * What an editor operation reads from its editor Logic, at the time of each
 * read. Each operation names only the parts that it needs.
 */
export type EditorContext = {
  deps: MemexEditorDependencies;
  /** The current signal of the Logic. A restart of the Logic replaces it. */
  getSignal: () => AbortSignal;
  getEditor: () => Editor | null;
  getInputs: () => MemexEditorLogicProps;
  getLastKnownSelection: () => EditorSelectionRange | null;
  setLastKnownSelection: (selection: EditorSelectionRange) => void;
  toRuntimeContent: (content: Content) => Content;
  /** The cleanup runs when the Logic closes, or when the caller runs it. */
  registerCleanup: (cleanup: () => void) => () => void;
};

export function captureCurrentSelection(
  context: Pick<
    EditorContext,
    "getEditor" | "getLastKnownSelection" | "setLastKnownSelection"
  >,
  editor: Editor,
): EditorSelectionRange | null {
  if (editor.isDestroyed === true) {
    return null;
  }

  const selection = editor.state.selection;
  if (
    !(selection instanceof TextSelection) &&
    !(selection instanceof NodeSelection)
  ) {
    return context.getLastKnownSelection();
  }

  const range = { from: selection.from, to: selection.to };
  context.setLastKnownSelection(range);
  return range;
}

export function isCurrentLiveEditor(
  context: Pick<EditorContext, "getEditor">,
  editor: Editor,
): boolean {
  return context.getEditor() === editor && editor.isDestroyed !== true;
}

export function getCurrentLiveEditor(
  context: Pick<EditorContext, "getEditor">,
): Editor | null {
  const editor = context.getEditor();
  if (!editor || editor.isDestroyed === true) {
    return null;
  }
  return editor;
}

export function resolveInsertionTarget(
  context: Pick<
    EditorContext,
    "getEditor" | "getLastKnownSelection" | "setLastKnownSelection"
  >,
  editor: Editor,
  preferred?: EditorSelectionRange,
): EditorSelectionRange {
  const currentSelection = captureCurrentSelection(context, editor);
  const candidates = [
    preferred,
    currentSelection,
    context.getLastKnownSelection(),
  ];

  for (const candidate of candidates) {
    if (isValidSelectionRange(editor, candidate)) {
      return candidate;
    }
  }

  return getDocumentEndSelection(editor);
}

/** Runs a change by the program, also while the user cannot edit. */
export function runProgrammaticEditorMutation<T>(
  context: Pick<EditorContext, "getInputs">,
  editor: Editor,
  mutation: () => T,
): T {
  const canSetEditable = typeof editor.setEditable === "function";
  const shouldRestoreReadOnly =
    canSetEditable && !editor.isEditable && !context.getInputs().editable;

  if (shouldRestoreReadOnly) {
    editor.setEditable(true, false);
  } else if (
    canSetEditable &&
    !editor.isEditable &&
    context.getInputs().editable
  ) {
    editor.setEditable(true);
  }

  try {
    return mutation();
  } finally {
    if (shouldRestoreReadOnly && !editor.isDestroyed) {
      editor.setEditable(false, false);
    }
  }
}

export function cacheEditorSelectionRange(
  context: Pick<EditorContext, "getEditor" | "setLastKnownSelection">,
  range?: EditorSelectionRange,
) {
  const editor = getCurrentLiveEditor(context);
  if (!editor || !range || !isValidSelectionRange(editor, range)) {
    return;
  }

  context.setLastKnownSelection(range);
}

export function readSelectedText(
  context: Pick<EditorContext, "getEditor">,
): string {
  const editor = getCurrentLiveEditor(context);
  const selection = editor?.state.selection;
  if (!editor || !(selection instanceof TextSelection) || selection.empty) {
    return "";
  }

  return editor.state.doc.textBetween(selection.from, selection.to, "\n");
}
