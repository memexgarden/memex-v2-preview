import type { Content } from "@tiptap/react";
import {
  addVoiceProcessingPlaceholder,
  getVoiceProcessingPlaceholderPosition,
  getVoiceProcessingReplacementRange,
  removeVoiceProcessingPlaceholder,
} from "../extensions/voice-processing-placeholder-extension";
import { getInsertableContent } from "./editor-document-content";
import {
  type EditorContext,
  getCurrentLiveEditor,
  resolveInsertionTarget,
  runProgrammaticEditorMutation,
} from "./live-editor";

export function insertVoicePlaceholder(
  context: Pick<
    EditorContext,
    "getEditor" | "getLastKnownSelection" | "setLastKnownSelection"
  >,
  params: {
    id: string;
    label: string;
  },
): boolean {
  const editor = getCurrentLiveEditor(context);
  if (!editor) {
    return false;
  }

  const selection = resolveInsertionTarget(
    context,
    editor,
    context.getLastKnownSelection() ?? undefined,
  );
  return addVoiceProcessingPlaceholder(editor, {
    ...params,
    position: selection.to,
    replacementRange: selection.from < selection.to ? selection : undefined,
  });
}

export function replaceVoicePlaceholder(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  id: string,
  content: Content,
): boolean {
  const editor = getCurrentLiveEditor(context);
  if (!editor) {
    return false;
  }

  const position = getVoiceProcessingPlaceholderPosition(editor, id);
  if (position == null) {
    return false;
  }

  const replacementRange = getVoiceProcessingReplacementRange(editor, id);
  const insertableContent = getInsertableContent(content);
  if (Array.isArray(insertableContent) && insertableContent.length === 0) {
    return false;
  }
  const didInsert = runProgrammaticEditorMutation(context, editor, () =>
    editor.commands.insertContentAt(
      replacementRange ?? position,
      insertableContent,
    ),
  );
  if (!didInsert) {
    return false;
  }

  removeVoiceProcessingPlaceholder(editor, id);
  return true;
}

export function removeVoicePlaceholder(
  context: Pick<EditorContext, "getEditor">,
  id: string,
): boolean {
  const editor = getCurrentLiveEditor(context);
  return editor ? removeVoiceProcessingPlaceholder(editor, id) : false;
}
