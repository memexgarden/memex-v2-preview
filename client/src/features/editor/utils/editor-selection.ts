import type { Editor } from "@tiptap/react";
import { hasMeaningfulProseMirrorNodeContent } from "./editor-document-content";

export type EditorSelectionRange = {
  from: number;
  to: number;
};

export function getDocumentEndSelection(editor: Editor): EditorSelectionRange {
  const endPos = editor.state.doc.content.size;
  return {
    from: endPos,
    to: endPos,
  };
}

export function getDocumentEndCursorPosition(editor: Editor): number {
  return Math.max(1, editor.state.doc.content.size - 1);
}

export function isValidSelectionRange(
  editor: Editor,
  range: EditorSelectionRange | null | undefined,
): range is EditorSelectionRange {
  if (!range) {
    return false;
  }

  const maxPos = editor.state.doc.content.size;
  return (
    Number.isInteger(range.from) &&
    Number.isInteger(range.to) &&
    range.from >= 0 &&
    range.to >= range.from &&
    range.to <= maxPos
  );
}

export function getEmptyParagraphReplacementRange(
  editor: Editor,
  selection: EditorSelectionRange,
): EditorSelectionRange | null {
  try {
    const resolvedPos = editor.state.doc.resolve(selection.from);

    for (let depth = resolvedPos.depth; depth > 0; depth--) {
      const node = resolvedPos.node(depth);
      if (node.type.name !== "paragraph") {
        continue;
      }

      if (hasMeaningfulProseMirrorNodeContent(node)) {
        return null;
      }

      return {
        from: resolvedPos.before(depth),
        to: resolvedPos.after(depth),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function getMeaningfullyEmptyDocumentReplacementRange(
  editor: Editor,
): EditorSelectionRange | null {
  const { doc } = editor.state;

  if (doc.childCount !== 1) {
    return null;
  }

  const firstChild = doc.firstChild;
  if (
    firstChild == null ||
    firstChild.type.name !== "paragraph" ||
    hasMeaningfulProseMirrorNodeContent(firstChild)
  ) {
    return null;
  }

  return {
    from: 0,
    to: doc.content.size,
  };
}

export function isAtStartOfTextBlock(
  editor: Editor,
  selection: EditorSelectionRange,
): boolean {
  try {
    return editor.state.doc.resolve(selection.from).parentOffset === 0;
  } catch {
    return false;
  }
}
