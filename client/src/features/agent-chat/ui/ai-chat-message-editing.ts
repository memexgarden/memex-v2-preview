import type { JSONContent } from "@tiptap/core";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/page-interactions/types";
import {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import {
  copyEditorContent,
  type EditorCopyFormat,
} from "@/features/editor-copy/serialization";
import { getMessageMarkdown } from "./timeline/message-text";
import { isEmptyJsonDoc } from "./chat-content-helpers";
import { convertPromptTextToHtml } from "./chat-message-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { resolveReference, waitForEditorReady } from "./ai-chat-references";
import { getDraftInputMessage } from "./ai-chat-thread-creation";

export type AIChatMessageEditingContext = Pick<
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

export function setEditMode(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  mode: "edit" | "view",
) {
  if (ctx.getState().editModes[messageId] === mode) {
    return;
  }
  const message = ctx
    .getState()
    .messages.find((entry) => String(entry.id) === messageId);
  if (mode === "edit" && message?.llmMessage?.role === "user") {
    ctx.fields.messageEditSnapshots.set(
      messageId,
      structuredClone(message.content),
    );
  } else if (mode === "view") {
    ctx.fields.messageEditSnapshots.delete(messageId);
  }
  ctx.setState({
    editModes: {
      ...ctx.getState().editModes,
      [messageId]: mode,
    },
  });
}

export function cancelMessageEdit(
  ctx: AIChatMessageEditingContext,
  messageId: string,
): void {
  const content = ctx.fields.messageEditSnapshots.get(messageId);
  if (content == null) {
    return;
  }
  ctx.setState({
    messages: ctx
      .getState()
      .messages.map((message) =>
        String(message.id) === messageId ? { ...message, content } : message,
      ),
  });
  ctx.deps.globalLogic
    .getEditor?.(ctx.getEditorCacheId(messageId))
    ?.setContent(content);
  setEditMode(ctx, messageId, "view");
}

export function setSearchOpen(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  isOpen: boolean,
) {
  if (ctx.getState().isSearchOpen[messageId] === isOpen) {
    return;
  }
  ctx.setState({
    isSearchOpen: {
      ...ctx.getState().isSearchOpen,
      [messageId]: isOpen,
    },
  });
}

export function setTagPickerOpen(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  isOpen: boolean,
) {
  if (ctx.getState().isTagPickerOpen[messageId] === isOpen) {
    return;
  }
  ctx.setState({
    isTagPickerOpen: {
      ...ctx.getState().isTagPickerOpen,
      [messageId]: isOpen,
    },
  });
}

export function setCopyMenuOpen(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  isOpen: boolean,
) {
  if (ctx.getState().isCopyMenuOpen[messageId] === isOpen) {
    return;
  }
  ctx.setState({
    isCopyMenuOpen: {
      ...ctx.getState().isCopyMenuOpen,
      [messageId]: isOpen,
    },
  });
}

export async function handleSearchSelect(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  entity: ContentEntity & { searchChunkContext?: SearchChunkContext },
) {
  let contentId = entity.id;

  const editor = ctx.deps.globalLogic.getEditor(
    ctx.getEditorCacheId(messageId),
  );
  if (!editor) {
    return;
  }

  setSearchOpen(ctx, messageId, false);
  editor.focus?.(true);
  await editor.addMention({
    contentId,
    searchChunkContext:
      entity.searchChunkContext != null
        ? JSON.stringify(entity.searchChunkContext)
        : undefined,
  });
}

export async function handleTagSelect(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  tag: TagEntity,
) {
  const editor = ctx.deps.globalLogic.getEditor(
    ctx.getEditorCacheId(messageId),
  );
  if (!editor) {
    return;
  }
  editor.focus?.(true);
  await editor.addMention({
    contentId: tag.id,
    tagId: tag.id,
  });
}

export function setActiveEditorId(
  ctx: AIChatMessageEditingContext,
  id: string,
) {
  const cacheId = ctx.getEditorCacheId(id);
  ctx.deps.globalLogic.setActiveEditorId(cacheId);
}

export function appendPromptToActiveEditor(
  ctx: AIChatMessageEditingContext,
  promptText: string,
) {
  const activeEditor = ctx.deps.globalLogic.getActiveEditor();
  if (!activeEditor) {
    return;
  }

  const html = convertPromptTextToHtml(promptText);
  if (html) {
    activeEditor.appendContent(html);
  }
}

export function handleMessageContentChanged(
  ctx: AIChatMessageEditingContext,
  messageId: string,
  content: JSONContent,
) {
  const hasChanged = ctx
    .getState()
    .messages.some(
      (message) =>
        String(message.id) === messageId &&
        JSON.stringify(message.content) !== JSON.stringify(content),
    );
  if (ctx.isDebugAskAIEnabled()) {
    ctx.deps.services.logger.debug(
      "[AskAI][ai-chat-logic] handleMessageContentChanged",
      {
        messageId,
        hasChanged,
        threadId: ctx.getState().threadId,
        draftEditorGeneration: ctx.getState().draftEditorGeneration,
      },
    );
  }
  if (!hasChanged) {
    return;
  }

  ctx.setState({
    messages: ctx.getState().messages.map((message) =>
      String(message.id) === messageId
        ? {
            ...message,
            content,
          }
        : message,
    ),
  });
}

export async function quoteAssistantMessage(
  ctx: AIChatMessageEditingContext,
  messageId: number,
  text: string,
): Promise<void> {
  const signal = ctx.getSignal();
  const threadId = ctx.getState().threadId;
  const message = ctx
    .getState()
    .messages.find((entry) => entry.id === messageId);
  const draft = getDraftInputMessage(ctx);
  if (!threadId || !message || !draft) {
    throw new Error("The chat is no longer available for quoting");
  }
  if (!message.persistedMessageId) {
    throw new Error("The response must finish saving before it can be quoted");
  }
  setEditMode(ctx, String(draft.id), "edit");
  const editorId = ctx.getEditorCacheId(String(draft.id));
  const editor = await waitForEditorReady(ctx, editorId);
  if (signal.aborted) return;
  if (!editor) throw new Error("The reply editor is not ready");
  ctx.deps.globalLogic.setActiveEditorId(editorId);
  editor.focusEndWithoutHostScroll(true);
  await editor.addMention({
    contentId: threadId,
    chatMessageId: message.persistedMessageId,
  });
  if (signal.aborted) return;
  editor.appendStructuredContent([
    {
      type: "blockquote",
      content: text.split("\n").map((line) => ({
        type: "paragraph",
        content: line ? [{ type: "text", text: line }] : [],
      })),
    },
    { type: "paragraph" },
  ]);
  editor.focusEndWithoutHostScroll(true);
}

export async function copyMessage(
  ctx: AIChatMessageEditingContext,
  messageId: number,
  format: EditorCopyFormat,
) {
  const message = ctx.getState().messages.find((m) => m.id === messageId);
  if (!message) {
    return;
  }

  await copyEditorContent({
    content: getMessageContentForCopy(ctx, message),
    format,
    resolveReference: (attrs) => resolveReference(ctx, attrs),
    clipboardService: ctx.deps.services.clipboard,
  });
}

export function getMessageContentForCopy(
  ctx: AIChatMessageEditingContext,
  message: ChatMessageEntity,
): string | JSONContent {
  // An answer is shown from its Markdown source, so it is copied from it.
  if (message.llmMessage?.role === "assistant") {
    return getMessageMarkdown(message);
  }
  const liveEditor = ctx.deps.globalLogic.getEditor?.(
    ctx.getEditorCacheId(message.id.toString()),
  );
  const liveContent = liveEditor?.getEditorJSONState();
  if (liveContent != null && !isEmptyJsonDoc(liveContent)) {
    return liveContent;
  }

  return message.content;
}
