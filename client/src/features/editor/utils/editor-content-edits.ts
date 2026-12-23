import type { Content } from "@tiptap/react";
import { TextSelection } from "prosemirror-state";
import { isAtStartOfTextBlock } from "./editor-selection";
import {
  convertSimpleHtmlToParagraphContent,
  getInsertableContent,
} from "./editor-document-content";
import {
  captureCurrentSelection,
  type EditorContext,
  resolveInsertionTarget,
  runProgrammaticEditorMutation,
} from "./live-editor";

export function setEditorContent(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  content: Content,
) {
  const editor = context.getEditor();
  if (!editor) {
    return;
  }

  runProgrammaticEditorMutation(context, editor, () => {
    editor.commands.setContent(content);
  });
}

export function clearEditorContent(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
) {
  const editor = context.getEditor();
  if (!editor) {
    return;
  }

  runProgrammaticEditorMutation(context, editor, () => {
    editor.commands.clearContent();
  });
}

export function appendHtmlContent(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  htmlContent: string,
) {
  const editor = context.getEditor();
  if (!editor) return;

  runProgrammaticEditorMutation(context, editor, () => {
    const content = convertSimpleHtmlToParagraphContent(htmlContent);
    if (Array.isArray(content) && content.length === 0) {
      return;
    }
    const endPos = editor.state.doc.content.size;
    editor
      .chain()
      .focus(false, { scrollIntoView: false })
      .setTextSelection(endPos)
      .insertContent(content)
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const pos = tr.selection.to;
          tr.setSelection(TextSelection.create(tr.doc, pos));
        }
        return true;
      })
      .run();
  });
}

export function appendStructuredContent(
  context: Pick<EditorContext, "getEditor" | "getInputs" | "toRuntimeContent">,
  content: Content,
) {
  const editor = context.getEditor();
  if (!editor) return;

  runProgrammaticEditorMutation(context, editor, () => {
    const endPos = editor.state.doc.content.size;
    editor
      .chain()
      .focus(false, { scrollIntoView: false })
      .setTextSelection(endPos)
      .insertContent(
        context.getInputs().context === "agent-chat"
          ? getInsertableContent(context.toRuntimeContent(content))
          : content,
      )
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const pos = tr.selection.to;
          tr.setSelection(TextSelection.create(tr.doc, pos));
        }
        return true;
      })
      .run();
  });
}

export function insertStructuredContentAtCursor(
  context: Pick<
    EditorContext,
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
    | "toRuntimeContent"
  >,
  content: Content,
  options?: { startOnNewLine?: boolean },
) {
  const editor = context.getEditor();
  if (!editor) {
    return;
  }

  runProgrammaticEditorMutation(context, editor, () => {
    const insertableContent = getInsertableContent(
      context.getInputs().context === "agent-chat"
        ? context.toRuntimeContent(content)
        : content,
    );
    if (Array.isArray(insertableContent) && insertableContent.length === 0) {
      return;
    }

    const insertionTarget = resolveInsertionTarget(context, editor);
    const shouldInsertNewLine =
      options?.startOnNewLine && !isAtStartOfTextBlock(editor, insertionTarget);

    const chain = editor.chain().focus();
    if (insertionTarget.from === insertionTarget.to) {
      chain.setTextSelection(insertionTarget.from);
    } else {
      chain.setTextSelection(insertionTarget);
    }

    if (shouldInsertNewLine) {
      chain.enter();
    }

    chain
      .insertContent(insertableContent)
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const pos = tr.selection.to;
          tr.setSelection(TextSelection.create(tr.doc, pos));
        }
        return true;
      })
      .run();

    captureCurrentSelection(context, editor);
  });
}

export function appendText(
  context: Pick<EditorContext, "getEditor" | "getInputs" | "toRuntimeContent">,
  text: string,
) {
  if (!context.getEditor() || text.length === 0) {
    return;
  }
  appendStructuredContent(context, {
    type: "text",
    text,
  });
}
