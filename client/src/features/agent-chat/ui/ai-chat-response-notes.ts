import { generateUUID } from "@app/common/utils/generate-uuid";
import type { JSONContent } from "@tiptap/core";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/page-interactions/types";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import { convertMarkdownToEditorContent } from "../utils/markdown-to-editor-content";
import { normalizeResponseNoteReferenceBlocks } from "./chat-content-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { getMessageContentForCopy } from "./ai-chat-message-editing";
import {
  ensureCurrentPageReferenceTitleInCache,
  getCurrentPageContentId,
} from "./ai-chat-references";

export type AIChatResponseNotesContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "deps"
  | "executeTask"
  | "fields"
  | "getEditorCacheId"
  | "getInputs"
  | "getLiveGlobalState"
  | "getSignal"
  | "getState"
  | "hasExplicitChatModelSelection"
  | "hasValidOpenRouterApiKey"
  | "isDebugAskAIEnabled"
  | "liveViewSource"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "plugins"
  | "resetComposerInstantExecute"
  | "resolveContentEntityByAnyId"
  | "setState"
  | "unavailableChatModelMessage"
  | "waitForInitialization"
>;

function getResponseNoteTargetContentId(
  ctx: AIChatResponseNotesContext,
): ContentEntity["id"] | null {
  const currentContentId = getCurrentPageContentId(ctx);
  if (currentContentId) {
    ensureCurrentPageReferenceTitleInCache(ctx, currentContentId);
    return currentContentId;
  }

  return ctx.getState().threadId ?? null;
}

function buildNoteContentFromMessage(
  ctx: AIChatResponseNotesContext,
  message: ChatMessageEntity,
): JSONContent {
  const content = getMessageContentForCopy(ctx, message);
  if (typeof content === "string") {
    return {
      type: "doc",
      content: convertMarkdownToEditorContent(content),
    };
  }

  const clonedContent = JSON.parse(JSON.stringify(content)) as JSONContent;
  if (clonedContent.type === "doc") {
    return clonedContent;
  }

  return {
    type: "doc",
    content: [clonedContent],
  };
}

function prepareResponseNoteContentForSave(
  ctx: AIChatResponseNotesContext,
  params: {
    content: JSONContent;
  },
): JSONContent {
  return normalizeResponseNoteReferenceBlocks(params.content);
}

export async function createNoteFromMessage(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
): Promise<void> {
  const message = ctx.getState().messages.find((m) => m.id === messageId);
  if (message?.llmMessage?.role !== "assistant") {
    return;
  }

  const existingNote = ctx.getState().responseNotesByMessageId[messageId];
  if (existingNote != null) {
    return;
  }

  const targetContentId = getResponseNoteTargetContentId(ctx);
  if (!targetContentId) {
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "No content found to attach this note to.",
    });
    return;
  }

  const noteId = generateUUID();
  const noteContent = prepareResponseNoteContentForSave(ctx, {
    content: buildNoteContentFromMessage(ctx, message),
  });
  ctx.setState({
    responseNotesByMessageId: {
      ...ctx.getState().responseNotesByMessageId,
      [messageId]: { noteId, targetContentId },
    },
  });

  try {
    await ctx.deps.globalLogic.saveNoteToPage(
      noteContent,
      targetContentId,
      noteId,
      false,
    );
  } catch (error) {
    const { [messageId]: _failedNote, ...remainingNotes } =
      ctx.getState().responseNotesByMessageId;
    ctx.setState({ responseNotesByMessageId: remainingNotes });
    throw error;
  }
}

export function openOrCreateResponseNote(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
  hasResponseNote: boolean,
): void {
  if (hasResponseNote) {
    openResponseNote(ctx, messageId);
    return;
  }

  void createNoteFromMessage(ctx, messageId);
}

export function openResponseNote(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
): void {
  const note = ctx.getState().responseNotesByMessageId[messageId];
  if (note == null) {
    return;
  }

  if (ctx.getInputs().displayContext === "dashboard") {
    ctx.getInputs().events.emitDetached({
      type: "showNotes",
      contentEntityId: note.targetContentId,
      initialEditNoteId: note.noteId,
    });
    return;
  }

  ctx.getInputs().events.emitDetached({
    type: "sidebarOpen",
    tab: "notes",
    forceOpen: true,
    initialEditNoteId: note.noteId,
    notesContentEntityId: note.targetContentId,
  });
}
