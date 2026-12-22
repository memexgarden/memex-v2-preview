import type { Editor } from "@tiptap/react";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import {
  mentionSuggestionPluginKey,
  tagPickerSuggestionPluginKey,
} from "../suggestion-extensions";
import {
  insertMentionFromEntity,
  insertTagReference,
} from "./insert-editor-reference";
import {
  type EditorSelectionRange,
  isValidSelectionRange,
} from "./editor-selection";
import {
  type EditorContext,
  getCurrentLiveEditor,
  isCurrentLiveEditor,
  runProgrammaticEditorMutation,
} from "./live-editor";

export type SelectedMention = {
  entity: ContentEntity & { searchChunkContext?: SearchChunkContext };
  rangeToDelete?: EditorSelectionRange;
};

/** Puts the selected item in the place of the typed mention. */
export function insertSelectedMention(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  editor: Editor,
  { entity, rangeToDelete }: SelectedMention,
) {
  const suggestionState = mentionSuggestionPluginKey.getState(editor.state) as {
    active: boolean;
    range: { from: number; to: number };
  } | null;
  void insertMentionFromEntity(context, {
    entity,
    editorRole: context.getInputs().type ?? "user",
    rangeToDelete:
      rangeToDelete ??
      (suggestionState?.active ? suggestionState.range : undefined),
    insertWithNewParagraph: true,
  });
}

/** Puts the selected tag in the place of the typed tag name. */
export function insertSelectedTag(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  editor: Editor,
  tag: TagEntity,
) {
  const suggestionState = tagPickerSuggestionPluginKey.getState(
    editor.state,
  ) as {
    active: boolean;
    range: { from: number; to: number };
  } | null;
  if (!suggestionState?.active) return;
  if (context.getInputs().editorState === "search") {
    editor
      .chain()
      .focus(false, { scrollIntoView: false })
      .insertContentAt(suggestionState.range, {
        type: "text",
        text: `#${tag.name} `,
      })
      .run();
    return;
  }
  void insertTagReference(context, {
    tag,
    editorRole: context.getInputs().type ?? "user",
    rangeToDelete: suggestionState.range,
  });
}

/** Deletes the typed mention, whose range the start of the popup kept. */
export function deleteCachedMentionTrigger(
  context: Pick<
    EditorContext,
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
) {
  const editor = getCurrentLiveEditor(context);
  const range = context.getLastKnownSelection();
  if (
    !editor ||
    !isValidSelectionRange(editor, range) ||
    range.from === range.to
  ) {
    return;
  }

  const insertionPosition = range.from;
  runProgrammaticEditorMutation(context, editor, () => {
    editor.commands.deleteRange(range);
  });
  if (!isCurrentLiveEditor(context, editor)) {
    return;
  }

  const collapsedPosition = Math.min(
    insertionPosition,
    editor.state.doc.content.size,
  );
  const collapsedRange = {
    from: collapsedPosition,
    to: collapsedPosition,
  };
  if (!isValidSelectionRange(editor, collapsedRange)) {
    return;
  }

  context.setLastKnownSelection(collapsedRange);
  editor.commands.setTextSelection(collapsedRange);
}
