import { extractTextFromTiptapJSON } from "@app/common/features/annotations/types";
import type {
  ChatMessageEntity,
  ChatMessageMemexMetadata,
  ChatMessagePart,
  ChatMessageRole,
  ChatMessageType,
  LegacyChatMessageEntity,
} from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/types/tiptap-json-content";
import {
  CHAT_THREAD_MESSAGE_SCHEMA_VERSION,
  isChatMessageRecord,
  isChatMessageToolResultState,
  type OpenRouterMessage,
} from "../types";

const getToolInvocationState = (part: ChatMessagePart): string | undefined => {
  const toolInvocation = part.toolInvocation;
  if (!isChatMessageRecord(toolInvocation)) {
    return undefined;
  }

  return typeof toolInvocation.state === "string"
    ? toolInvocation.state
    : undefined;
};

export function deriveChatMessageType(
  parts: ChatMessagePart[],
  role: ChatMessageRole,
): ChatMessageType {
  if (role === "signal") {
    return "signal";
  }

  const toolInvocationParts = parts.filter(
    (part) => part.type === "tool-invocation",
  );
  if (toolInvocationParts.length > 0) {
    return toolInvocationParts.every((part) => {
      const state = getToolInvocationState(part);
      return isChatMessageToolResultState(state);
    })
      ? "tool-result"
      : "tool-call";
  }

  if (parts.some((part) => part.type === "text")) {
    return "text";
  }

  if (parts.some((part) => part.type === "reasoning")) {
    return "reasoning";
  }

  if (
    parts.some(
      (part) =>
        part.type === "source" ||
        part.type === "source-url" ||
        part.type === "source-document",
    )
  ) {
    return "source";
  }

  return "text";
}

export function createLegacyChatMessageId(
  threadId: string,
  legacyMessageId: number,
): string {
  return `chat:${threadId}:legacy-message:${legacyMessageId}`;
}

function convertOpenRouterContentToParts(
  content: OpenRouterMessage["content"],
): ChatMessagePart[] {
  if (typeof content === "string") {
    return content.length > 0 ? [{ type: "text", text: content }] : [];
  }

  return content.map((part): ChatMessagePart => {
    if (part.type === "text") {
      return { type: "text", text: part.text };
    }

    if (part.type === "image_url") {
      return {
        type: "file",
        mimeType: "image/*",
        data: part.image_url.url,
      };
    }

    return {
      type: "file",
      mimeType: "application/octet-stream",
      data: part.file.file_data,
      filename: part.file.filename,
    };
  });
}

function hasMeaningfulEditorContent(content: JSONContent): boolean {
  if (typeof content.text === "string" && content.text.trim().length > 0) {
    return true;
  }

  if (
    typeof content.type === "string" &&
    !["doc", "paragraph", "text", "hardBreak"].includes(content.type)
  ) {
    return true;
  }

  return (content.content ?? []).some(hasMeaningfulEditorContent);
}

function getLegacyMessageParts(
  message: LegacyChatMessageEntity,
): ChatMessagePart[] {
  if (message.llmMessage) {
    return convertOpenRouterContentToParts(message.llmMessage.content);
  }

  const editorText = extractTextFromTiptapJSON({
    content: message.content,
  }).trim();
  return editorText.length > 0 ? [{ type: "text", text: editorText }] : [];
}

function getLegacyMessageCreatedAt(params: {
  threadCreatedAt?: number;
  messageIndex: number;
}): string {
  const persistedTimestamp =
    typeof params.threadCreatedAt === "number" &&
    Number.isFinite(params.threadCreatedAt)
      ? params.threadCreatedAt
      : 0;
  const baseTimestamp =
    persistedTimestamp !== 0 && Math.abs(persistedTimestamp) < 100_000_000_000
      ? persistedTimestamp * 1000
      : persistedTimestamp;

  return new Date(baseTimestamp + params.messageIndex).toISOString();
}

export function convertLegacyChatMessage(params: {
  threadId: string;
  message: LegacyChatMessageEntity;
  messageIndex: number;
  threadCreatedAt?: number;
  resourceId?: string;
}): ChatMessageEntity {
  const { message } = params;
  const role = message.llmMessage?.role ?? "user";
  const parts = getLegacyMessageParts(message);
  const memexMetadata: ChatMessageMemexMetadata = {
    legacy_message_id: message.id,
    editor_content: message.content,
    llm_message: message.llmMessage,
    ai_run: message.aiRun,
    error: message.error,
    error_code: message.errorCode,
    draft: message.llmMessage == null,
    visibility: message.llmMessage == null ? "internal" : "conversation",
  };

  return {
    id: createLegacyChatMessageId(params.threadId, message.id),
    role,
    type: deriveChatMessageType(parts, role),
    createdAt: getLegacyMessageCreatedAt(params),
    threadId: params.threadId,
    resourceId: params.resourceId,
    content: {
      format: 2,
      parts,
      metadata: {
        memex: memexMetadata,
      },
    },
  };
}

export function convertLegacyChatMessages(params: {
  threadId: string;
  messages: LegacyChatMessageEntity[];
  threadCreatedAt?: number;
  resourceId?: string;
  dropEmptyTrailingDraft?: boolean;
}): ChatMessageEntity[] {
  const messages =
    params.dropEmptyTrailingDraft !== false &&
    params.messages.length > 0 &&
    params.messages.at(-1)?.llmMessage == null &&
    !hasMeaningfulEditorContent(params.messages.at(-1)!.content)
      ? params.messages.slice(0, -1)
      : params.messages;

  return messages.map((message, messageIndex) =>
    convertLegacyChatMessage({
      threadId: params.threadId,
      message,
      messageIndex,
      threadCreatedAt: params.threadCreatedAt,
      resourceId: params.resourceId,
    }),
  );
}

export function isLegacyChatMessageEntity(
  value: unknown,
): value is LegacyChatMessageEntity {
  return (
    isChatMessageRecord(value) &&
    typeof value.id === "number" &&
    Number.isFinite(value.id) &&
    isChatMessageRecord(value.content) &&
    value.content.format !== CHAT_THREAD_MESSAGE_SCHEMA_VERSION
  );
}
