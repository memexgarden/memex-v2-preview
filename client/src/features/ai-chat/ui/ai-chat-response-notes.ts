import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { JSONContent } from "@tiptap/core";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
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
  "deps" | "getEditorCacheId" | "getInputs" | "getState" | "setState"
>;

function getResponseNoteTargetContentId(
  ctx: Pick<AIChatOperationContext, "deps" | "getState">,
): ContentEntity["id"] | null {
  const currentContentId = getCurrentPageContentId(ctx);
  if (currentContentId) {
    ensureCurrentPageReferenceTitleInCache(ctx, currentContentId);
    return currentContentId;
  }

  return ctx.getState().threadId ?? null;
}

function buildNoteContentFromMessage(
  ctx: Pick<AIChatOperationContext, "deps" | "getEditorCacheId">,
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

function prepareResponseNoteContentForSave(params: {
  content: JSONContent;
}): JSONContent {
  return normalizeResponseNoteReferenceBlocks(params.content);
}

export function createNoteFromMessage(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
): Promise<void> {
  return runBoundaryEffect(saveMessageAsNote(ctx, messageId));
}

function saveMessageAsNote(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const note = addResponseNote(ctx, messageId);
    if (!note) return Effect.void;
    const { content, noteId, targetContentId } = note;
    return Effect.tryPromise({
      try: () =>
        ctx.deps.globalLogic.saveNoteToPage(
          content,
          targetContentId,
          noteId,
          false,
        ),
      catch: (error) => error,
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => removeFailedNote(ctx, { messageId, noteId })),
      ),
    );
  });
}

/** Marks the reply before the save. Gives null when there is nothing to save. */
function addResponseNote(
  ctx: AIChatResponseNotesContext,
  messageId: ChatMessageEntity["id"],
) {
  const { messages, responseNotesByMessageId } = ctx.getState();
  const message = messages.find((m) => m.id === messageId);
  if (
    message?.llmMessage?.role !== "assistant" ||
    responseNotesByMessageId[messageId] != null
  ) {
    return null;
  }

  const targetContentId = getResponseNoteTargetContentId(ctx);
  if (!targetContentId) {
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "No content found to attach this note to.",
    });
    return null;
  }

  const noteId = generateUUID();
  const content = prepareResponseNoteContentForSave({
    content: buildNoteContentFromMessage(ctx, message),
  });
  ctx.setState({
    responseNotesByMessageId: {
      ...responseNotesByMessageId,
      [messageId]: { noteId, targetContentId },
    },
  });
  return { content, noteId, targetContentId };
}

function removeFailedNote(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  { messageId, noteId }: { messageId: ChatMessageEntity["id"]; noteId: string },
): void {
  const { [messageId]: note, ...remainingNotes } =
    ctx.getState().responseNotesByMessageId;
  // Message IDs repeat in each thread, so the mark can be of another thread.
  if (note?.noteId !== noteId) return;
  ctx.setState({ responseNotesByMessageId: remainingNotes });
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

  // saveNoteToPage reports its own failure.
  void runBoundaryEffect(Effect.ignore(saveMessageAsNote(ctx, messageId)));
}

function openResponseNote(
  ctx: Pick<AIChatOperationContext, "getInputs" | "getState">,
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
