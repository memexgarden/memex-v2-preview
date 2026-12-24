import type { MemexEditorRef } from "../types";
import type { EditorActions } from "./editor-actions";
import { waitUntilEditorReady } from "./editor-commands";
import type { EditorContext } from "./live-editor";

/** Builds the ref that the owner of the editor component gets. */
export const createEditorRef = (
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "getSignal" | "toRuntimeContent"
  >,
  actions: Pick<
    EditorActions,
    | "focus"
    | "focusWithoutHostScroll"
    | "focusEndWithoutHostScroll"
    | "getEditorJSONState"
    | "getSelectedText"
    | "insertVoiceProcessingPlaceholder"
    | "replaceVoiceProcessingPlaceholder"
    | "removeVoiceProcessingPlaceholder"
    | "appendContent"
    | "appendStructuredContent"
    | "appendText"
    | "clearContent"
    | "onBlur"
    | "isEmpty"
    | "isEditable"
    | "getEditorId"
    | "insertImageFromBase64"
    | "getEditorHtmlState"
    | "setContent"
    | "insertStructuredContentAtCursor"
    | "addMention"
  >,
  {
    confirmEdit,
    cancelEdit,
    executeEditorCommand,
  }: Pick<
    MemexEditorRef,
    "confirmEdit" | "cancelEdit" | "executeEditorCommand"
  >,
): MemexEditorRef => ({
  focus: actions.focus,
  focusWithoutHostScroll: actions.focusWithoutHostScroll,
  focusEndWithoutHostScroll: actions.focusEndWithoutHostScroll,
  getEditorJSONState: actions.getEditorJSONState,
  getSelectedText: actions.getSelectedText,
  insertVoiceProcessingPlaceholder: actions.insertVoiceProcessingPlaceholder,
  replaceVoiceProcessingPlaceholder: actions.replaceVoiceProcessingPlaceholder,
  removeVoiceProcessingPlaceholder: actions.removeVoiceProcessingPlaceholder,
  appendContent: actions.appendContent,
  appendStructuredContent: actions.appendStructuredContent,
  appendText: actions.appendText,
  clearContent: actions.clearContent,
  onBlur: actions.onBlur,
  isEmpty: actions.isEmpty,
  isEditable: actions.isEditable,
  getEditorId: actions.getEditorId,
  insertImageFromBase64: actions.insertImageFromBase64,
  isReady: () => context.getEditor() != null,
  waitUntilReady: (timeoutMs = 5000) =>
    waitUntilEditorReady(context, timeoutMs),
  getEditorHtmlState: () =>
    actions.getEditorHtmlState(context.getInputs().type),
  setContent: (content) =>
    actions.setContent(context.toRuntimeContent(content)),
  insertStructuredContentAtCursor: (content, options) =>
    actions.insertStructuredContentAtCursor(
      context.toRuntimeContent(content),
      options,
    ),
  addMention: (mention, options) =>
    actions.addMention(mention, context.getInputs().type, options),
  confirmEdit,
  executeEditorCommand,
  cancelEdit,
  isFocused: () => context.getEditor()?.isFocused === true,
  setAnimationEnabled: (enabled) =>
    context.getEditor()?.commands.setAnimationEnabled(enabled),
  resetSegmentIndex: () => context.getEditor()?.commands.resetSegmentIndex(),
});
