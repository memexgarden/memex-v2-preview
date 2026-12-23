import type { Content } from "@tiptap/react";
import type { AddMentionOptions } from "../types";
import {
  normalizeDocForStorage,
  type MemexReferenceStorageAttrs,
} from "./reference-storage";
import { addEditorMention } from "./add-editor-mention";
import { readEditorHtml } from "./editor-runtime-content";
import {
  insertReferenceContent,
  insertMentionFromEntity,
  insertTagReference,
  type InsertMentionParams,
  type InsertReferenceOptions,
  type InsertTagParams,
} from "./insert-editor-reference";
import {
  appendHtmlContent,
  appendStructuredContent,
  appendText,
  clearEditorContent,
  insertStructuredContentAtCursor,
  setEditorContent,
} from "./editor-content-edits";
import {
  insertVoicePlaceholder,
  removeVoicePlaceholder,
  replaceVoicePlaceholder,
} from "./voice-placeholder";
import { isMeaningfullyEmpty } from "./editor-document-content";
import {
  focusEditor,
  focusEditorEndWithoutHostScroll,
  focusEditorWithoutHostScroll,
} from "./editor-focus";
import { type EditorContext, readSelectedText } from "./live-editor";
import {
  type InsertImageParams,
  insertAndUploadImage,
  insertImageFromBase64,
  updateReferenceNodeAttrs,
} from "./editor-image-upload";

/** What the owner of an editor can do with it, bound to one editor Logic. */
export const createEditorActions = (context: EditorContext) => ({
  insertReferenceContent: (
    attrs: MemexReferenceStorageAttrs,
    editorRole: "user" | "assistant",
    options?: InsertReferenceOptions,
  ) => insertReferenceContent(context, attrs, editorRole, options),
  insertMentionFromEntity: (params: InsertMentionParams) =>
    insertMentionFromEntity(context, params),
  insertTagReference: (params: InsertTagParams) =>
    insertTagReference(context, params),
  focus: (force?: boolean) => focusEditor(context, force),
  focusWithoutHostScroll: (force?: boolean) =>
    focusEditorWithoutHostScroll(context, force),
  focusEndWithoutHostScroll: (force?: boolean) =>
    focusEditorEndWithoutHostScroll(context, force),
  getEditorJSONState: () => {
    const doc = context.getEditor()?.getJSON() || {
      type: "doc",
      content: [],
    };
    return normalizeDocForStorage(doc);
  },
  getSelectedText: () => readSelectedText(context),
  insertVoiceProcessingPlaceholder: (params: { id: string; label: string }) =>
    insertVoicePlaceholder(context, params),
  replaceVoiceProcessingPlaceholder: (id: string, content: Content) =>
    replaceVoicePlaceholder(context, id, content),
  removeVoiceProcessingPlaceholder: (id: string) =>
    removeVoicePlaceholder(context, id),
  getEditorHtmlState: (editorRole?: "user" | "assistant") =>
    readEditorHtml(context, editorRole),
  setContent: (content: Content) => setEditorContent(context, content),
  addMention: (
    mention: MemexReferenceStorageAttrs,
    editorRole?: "user" | "assistant",
    options?: AddMentionOptions,
  ) => addEditorMention(context, mention, editorRole, options),
  appendContent: (htmlContent: string) =>
    appendHtmlContent(context, htmlContent),
  appendStructuredContent: (content: Content) =>
    appendStructuredContent(context, content),
  insertStructuredContentAtCursor: (
    content: Content,
    options?: { startOnNewLine?: boolean },
  ) => insertStructuredContentAtCursor(context, content, options),
  appendText: (text: string) => appendText(context, text),
  clearContent: () => clearEditorContent(context),
  onBlur: () => {
    context.getEditor()?.commands.blur();
  },
  isEmpty: () => isMeaningfullyEmpty(context.getEditor()),
  isEditable: () => context.getEditor()?.isEditable ?? false,
  getEditorId: (): string => context.getInputs().editorId,
  updateReferenceNodeAttrs: (
    contentId: string,
    updates: Record<string, unknown>,
  ) => updateReferenceNodeAttrs(context, contentId, updates),
  insertAndUploadImage: (params: InsertImageParams) =>
    insertAndUploadImage(context, params),
  insertImageFromBase64: (imageBase64: string) =>
    insertImageFromBase64(context, imageBase64),
});

export type EditorActions = ReturnType<typeof createEditorActions>;
