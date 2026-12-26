import { Effect, Option } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { JSONContent } from "@tiptap/core";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
import {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import { copyEditorContentEffect } from "@/features/ai-chat/utils/editor-copy/serialization";
import type { EditorCopyFormat } from "@/features/ai-chat/utils/editor-copy/types";
import { getMessageMarkdown } from "./timeline/message-text";
import { isEmptyJsonDoc } from "./chat-content-helpers";
import { convertPromptTextToHtml } from "./chat-message-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { resolveReference, waitForEditorReady } from "./ai-chat-references";
import { getDraftInputMessage } from "./ai-chat-thread-creation";
import { isDebugAskAIEnabled } from "./ai-chat-view-source";

export type AIChatMessageEditingContext = Pick<
  AIChatOperationContext,
  "deps" | "getEditorCacheId"
>;

export function setEditMode(
  ctx: Pick<AIChatOperationContext, "fields" | "getState" | "setState">,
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
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getEditorCacheId" | "getState" | "setState"
  >,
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
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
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
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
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

export async function handleSearchSelect(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getEditorCacheId" | "getState" | "setState"
  >,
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
  ctx: Pick<AIChatOperationContext, "deps">,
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
  ctx: Pick<AIChatOperationContext, "deps" | "getState" | "setState">,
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
  if (isDebugAskAIEnabled(ctx)) {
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

export function quoteAssistantMessage(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "setState"
  >,
  messageId: number,
  text: string,
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      const { threadReads } = ctx.fields;
      const threadId = ctx.getState().threadId;
      const message = ctx
        .getState()
        .messages.find((entry) => entry.id === messageId);
      const draft = getDraftInputMessage(ctx);
      if (!threadId || !message || !draft) {
        return yield* Effect.fail(
          new Error("The chat is no longer available for quoting"),
        );
      }
      const { persistedMessageId } = message;
      if (!persistedMessageId) {
        return yield* Effect.fail(
          new Error("The response must finish saving before it can be quoted"),
        );
      }
      setEditMode(ctx, String(draft.id), "edit");
      const editorId = ctx.getEditorCacheId(String(draft.id));
      const readyEditor = yield* waitForEditorReady(ctx, editorId, threadReads);
      if (signal.aborted || Option.isNone(readyEditor)) return;
      const editor = readyEditor.value;
      if (!editor)
        return yield* Effect.fail(new Error("The reply editor is not ready"));
      ctx.deps.globalLogic.setActiveEditorId(editorId);
      editor.focusEndWithoutHostScroll(true);
      yield* Effect.tryPromise({
        try: async () =>
          editor.addMention({
            contentId: threadId,
            chatMessageId: persistedMessageId,
          }),
        catch: (error) => error,
      });
      if (signal.aborted || threadReads.aborted) return;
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
    }),
  );
}

export function copyMessage(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "getEditorCacheId"
    | "getState"
    | "resolveContentEntityByAnyId"
    | "getSignal"
  >,
  messageId: number,
  format: EditorCopyFormat,
): Promise<void> {
  return runBoundaryEffect(
    Effect.suspend(() => {
      const message = ctx.getState().messages.find((m) => m.id === messageId);
      if (!message) return Effect.void;
      return copyEditorContentEffect({
        signal: ctx.getSignal(),
        content: getMessageContentForCopy(ctx, message),
        format,
        resolveReference: (attrs) => resolveReference(ctx, attrs),
        clipboardService: ctx.deps.services.clipboard,
      });
    }),
  );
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
