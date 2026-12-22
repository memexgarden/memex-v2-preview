import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import {
  convertComposerCodeFenceOnEnter,
  exitComposerCodeBlockOnTrailingBlankLines,
  insertComposerIndentedCodeNewline,
} from "../t3-composer-keyboard";
import type { EditorContext } from "./live-editor";

export type EditorPopup = "mention" | "tagPicker";

export type EditorPopupInteraction = {
  isOpen: boolean;
  /** The user moved in the open popup with the keyboard. */
  hasInteracted: boolean;
};

/** Handles a key before Tiptap, and returns true when Tiptap must not see it. */
export function handleEditorKeydown(
  context: Pick<EditorContext, "getEditor" | "getInputs">,
  {
    event,
    popups,
    onPopupInteraction,
    isSoftwareKeyboardOpen,
    confirmEdit,
  }: {
    event: KeyboardEvent;
    popups: Readonly<Record<EditorPopup, Readonly<EditorPopupInteraction>>>;
    onPopupInteraction: (popup: EditorPopup) => void;
    isSoftwareKeyboardOpen: () => boolean;
    confirmEdit: (options: EditorConfirmEditOptions) => void;
  },
): boolean {
  const editor = context.getEditor();
  const inputs = context.getInputs();
  const isCmdEnter = event.key === "Enter" && (event.metaKey || event.ctrlKey);
  const isEscape = event.key === "Escape";
  const isArrowDown = event.key === "ArrowDown";
  const isArrowUp = event.key === "ArrowUp";
  const isEnter = event.key === "Enter";

  event.stopPropagation();

  if (popups.tagPicker.isOpen) {
    if (isEscape || isArrowDown || isArrowUp || isEnter) {
      onPopupInteraction("tagPicker");
      event.preventDefault();

      if (isEscape) {
        inputs.events.emitDetached({
          type: "tagPickerClose",
          editorInstanceId: inputs.editorId,
        });
        return true;
      }

      inputs.events.emitDetached({
        type: "tagPickerKeyDown",
        editorInstanceId: inputs.editorId,
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
      });
      return true;
    }

    if (!popups.tagPicker.hasInteracted) {
      return false;
    }
    event.stopPropagation();
    event.preventDefault();
    return false;
  } else if (popups.mention.isOpen) {
    if (isEscape || isArrowDown || isArrowUp || isEnter) {
      onPopupInteraction("mention");
      event.stopPropagation();
      event.preventDefault();
      inputs.events.emitDetached({
        type: "mentionKeyDown",
        editorInstanceId: inputs.editorId,
        key: event.key,
      });
      return true;
    }

    if (!popups.mention.hasInteracted) {
      return false;
    }
  }

  if (!popups.mention.isOpen && !popups.tagPicker.isOpen) {
    const isChatEditor = inputs.context === "agent-chat";
    if (isChatEditor && isEnter && !isCmdEnter && editor?.isEditable) {
      if (editor.isActive("codeBlock")) {
        if (
          exitComposerCodeBlockOnTrailingBlankLines(editor.view) ||
          insertComposerIndentedCodeNewline(editor.view)
        ) {
          event.preventDefault();
          return true;
        }
        return false;
      }
      if (convertComposerCodeFenceOnEnter(editor.view)) {
        event.preventDefault();
        return true;
      }
    }
    const isChatEnter =
      isChatEditor &&
      isEnter &&
      !event.shiftKey &&
      !event.altKey &&
      !event.repeat &&
      !isSoftwareKeyboardOpen();
    if ((isCmdEnter && (!isChatEditor || !event.repeat)) || isChatEnter) {
      event.preventDefault();
      event.stopPropagation();
      if (editor?.isEditable) {
        confirmEdit({ saveAsPrivate: event.shiftKey });
      }
      return true;
    }
    if (
      inputs.context === "agent-chat" &&
      isEnter &&
      event.shiftKey &&
      editor?.isEditable
    ) {
      event.preventDefault();
      editor.commands.keyboardShortcut("Enter");
      return true;
    }
  }
  if (isEscape) {
    event.preventDefault();
    event.stopPropagation();
    if (editor) {
      inputs.onCancel();
    }
    return true;
  }

  event.stopPropagation();
  return false;
}
