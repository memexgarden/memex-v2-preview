import { exitSuggestion } from "@tiptap/suggestion";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { mentionSuggestionPluginKey } from "./suggestion-extensions";
import type { EditorPopupState } from "../types";
import { handleEditorKeydown } from "./editor-keydown";
import {
  cacheEditorSelectionRange,
  type EditorContext,
  getCurrentLiveEditor,
} from "./live-editor";
import {
  deleteCachedMentionTrigger,
  insertSelectedMention,
  insertSelectedTag,
  type SelectedMention,
} from "./selected-suggestion";

export type EditorPopup = "mention" | "tagPicker";

type PopupProgress = Readonly<{
  isOpen: boolean;
  /** The user moved in the open popup with the keyboard. */
  hasInteracted: boolean;
}>;

/** What the key handler must know about the two popups. The Logic keeps it. */
export type EditorPopupProgress = Readonly<Record<EditorPopup, PopupProgress>> &
  Readonly<{
    /** The owner of the editor shows its own search for the mention. */
    isExternalSearchOpen: boolean;
  }>;

const CLOSED_POPUP: PopupProgress = { isOpen: false, hasInteracted: false };

export const NO_OPEN_POPUPS: EditorPopupProgress = {
  mention: CLOSED_POPUP,
  tagPicker: CLOSED_POPUP,
  isExternalSearchOpen: false,
};

/** Opens and closes the mention and tag popups, and inserts what they select. */
export const createEditorPopups = (
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  {
    getProgress,
    setProgress,
    isMentionShown,
    showMention,
    showTagPicker,
    isSoftwareKeyboardOpen,
    confirmEdit,
  }: {
    getProgress: () => EditorPopupProgress;
    setProgress: (progress: EditorPopupProgress) => void;
    isMentionShown: () => boolean;
    showMention: (state: EditorPopupState) => void;
    showTagPicker: (state: EditorPopupState) => void;
    isSoftwareKeyboardOpen: () => boolean;
    confirmEdit: (options: EditorConfirmEditOptions) => void;
  },
) => {
  const keepPopupProgress = (popup: EditorPopup, state: EditorPopupState) => {
    const progress = getProgress();
    setProgress({
      ...progress,
      [popup]: state?.isActive
        ? { ...progress[popup], isOpen: true }
        : CLOSED_POPUP,
    });
  };
  const setMentionState = (state: EditorPopupState) => {
    showMention(state);
    keepPopupProgress("mention", state);
  };
  const setTagPickerState = (state: EditorPopupState) => {
    showTagPicker(state);
    keepPopupProgress("tagPicker", state);
  };

  const consumeCachedMentionTriggerRange = () =>
    deleteCachedMentionTrigger(context);

  const closeMentionPopup = () => setMentionState(null);

  const closeTagPickerPopup = () => setTagPickerState(null);

  const closeMentionPopupAndEmit = () => {
    closeMentionPopup();
    context.getInputs().events?.emitDetached({
      type: "mentionClose",
      editorInstanceId: context.getInputs().editorId,
    });
  };

  const closeTagPickerPopupAndEmit = () => {
    closeTagPickerPopup();
    context.getInputs().events?.emitDetached({
      type: "tagPickerClose",
      editorInstanceId: context.getInputs().editorId,
    });
  };

  const closeExternalReferenceSearch = () => {
    setProgress({ ...getProgress(), isExternalSearchOpen: false });
    context.getInputs().onReferenceSearchStateChange?.(null);
  };

  const closeExternalReferenceSearchFromOverlay = () => {
    closeMentionPopupAndEmit();
    closeExternalReferenceSearch();
  };

  const openExternalReferenceSearch = () => {
    const { editorId, onReferenceSearchStateChange } = context.getInputs();
    if (
      !onReferenceSearchStateChange ||
      getProgress().isExternalSearchOpen ||
      !isMentionShown()
    ) {
      return;
    }
    setProgress({ ...getProgress(), isExternalSearchOpen: true });
    onReferenceSearchStateChange({
      editorId,
      onClose: closeExternalReferenceSearchFromOverlay,
    });
    const editor = getCurrentLiveEditor(context);
    if (editor) exitSuggestion(editor.view, mentionSuggestionPluginKey);
    consumeCachedMentionTriggerRange();
  };

  const openMentionPopup = (
    query: string,
    position: { x: number; y: number },
  ) => {
    setMentionState({ isActive: true, query, position });
    openExternalReferenceSearch();
  };

  const openTagPickerPopup = (
    query: string,
    position: { x: number; y: number },
  ) => setTagPickerState({ isActive: true, query, position });

  const handleSuggestionEvent = (event: ExtUIEvent) => {
    const { editorId } = context.getInputs();
    if (event.type === "mentionStart" && event.editorInstanceId === editorId) {
      cacheEditorSelectionRange(context, event.range);
      openMentionPopup(event.query, event.position);
    } else if (
      event.type === "mentionClose" &&
      event.editorInstanceId === editorId
    ) {
      closeMentionPopup();
    } else if (
      event.type === "tagPickerStart" &&
      event.editorInstanceId === editorId
    ) {
      openTagPickerPopup(event.query, event.position);
    } else if (
      event.type === "tagPickerClose" &&
      event.editorInstanceId === editorId
    ) {
      closeTagPickerPopup();
    }
  };

  const handleMentionSelect = (params: SelectedMention) => {
    const editor = getCurrentLiveEditor(context);
    if (!editor) return;
    closeMentionPopup();
    insertSelectedMention(context, editor, params);
  };

  const handleTagPickerSelect = async (tag: TagEntity) => {
    const editor = getCurrentLiveEditor(context);
    if (!editor) return;
    closeTagPickerPopup();
    insertSelectedTag(context, editor, tag);
  };

  const handleCentralizedKeydown = (event: KeyboardEvent): boolean =>
    handleEditorKeydown(context, {
      event,
      popups: getProgress(),
      onPopupInteraction: (popup) => {
        const progress = getProgress();
        setProgress({
          ...progress,
          [popup]: { ...progress[popup], hasInteracted: true },
        });
      },
      isSoftwareKeyboardOpen,
      confirmEdit,
    });

  return {
    handleSuggestionEvent,
    handleMentionSelect,
    handleTagPickerSelect,
    closeMentionPopupAndEmit,
    closeTagPickerPopupAndEmit,
    consumeCachedMentionTriggerRange,
    openMentionPopup,
    closeMentionPopup,
    closeExternalReferenceSearch,
    openTagPickerPopup,
    closeTagPickerPopup,
    handleCentralizedKeydown,
  };
};
