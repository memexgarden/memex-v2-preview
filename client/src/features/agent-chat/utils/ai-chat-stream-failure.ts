import type { JSONContent } from "@tiptap/core";
import { replacePromptReferencesWithStoredTokens } from "@app/common/features/ai-chat/utils/reference-tokens";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/page-interactions/types";
import { EMPTY_DOC } from "../ui/chat-content-helpers";
import { INSUFFICIENT_CREDITS_ERROR_CODE } from "../ui/chat-message-helpers";

/**
 * Puts the error reply of a failed stream into the messages. A partial reply
 * stays as the reply, and the error goes to the draft after it.
 */
export function applyStreamFailureReply(params: {
  currentMessages: ChatMessageEntity[];
  streamingMessageIndex: number;
  streamingMessage: ChatMessageEntity;
  liveDraft: ChatMessageEntity | undefined;
  rawAssistantContent: string;
  promptReferenceIdsByNumber: ReadonlyMap<number, string>;
  buildAssistantContent: (
    markdown: string,
    promptReferenceIdsByNumber?: ReadonlyMap<number, string>,
  ) => JSONContent;
  errorText: string;
  errorCode: unknown;
  isMemexCreditError: boolean;
}) {
  const {
    currentMessages,
    streamingMessageIndex,
    streamingMessage,
    liveDraft,
    rawAssistantContent,
    promptReferenceIdsByNumber,
    buildAssistantContent,
    errorText,
    errorCode,
    isMemexCreditError,
  } = params;
  const trailingDraftMessageIndex = currentMessages.length - 1;
  const streamDraft = currentMessages[trailingDraftMessageIndex];
  const trailingDraftMessage =
    liveDraft &&
    liveDraft.id === streamDraft?.id &&
    liveDraft.llmMessage == null
      ? liveDraft
      : streamDraft;

  const assistantContent = replacePromptReferencesWithStoredTokens(
    rawAssistantContent,
    {
      getContentIdForRefNumber: (refNumber) =>
        promptReferenceIdsByNumber.get(refNumber),
    },
  );
  const partialAssistantContent =
    rawAssistantContent.trim().length > 0
      ? buildAssistantContent(rawAssistantContent, promptReferenceIdsByNumber)
      : undefined;

  const errorMessage: ChatMessageEntity = {
    ...(partialAssistantContent && trailingDraftMessage
      ? trailingDraftMessage
      : streamingMessage),
    content: EMPTY_DOC,
    llmMessage: {
      role: "assistant",
      content: "",
    },
    error: errorText,
  };

  if (typeof errorCode === "string") {
    errorMessage.errorCode = errorCode;
  } else if (isMemexCreditError) {
    errorMessage.errorCode = INSUFFICIENT_CREDITS_ERROR_CODE;
  }

  if (partialAssistantContent && trailingDraftMessage) {
    currentMessages[streamingMessageIndex] = {
      ...streamingMessage,
      content: partialAssistantContent,
      llmMessage: {
        role: "assistant",
        content: assistantContent,
      },
    };
    currentMessages[trailingDraftMessageIndex] = errorMessage;
    currentMessages.push({
      id:
        currentMessages.reduce(
          (maxId, message) => Math.max(maxId, Number(message.id)),
          0,
        ) + 1,
      content: trailingDraftMessage.content,
    });
  } else {
    currentMessages[streamingMessageIndex] = errorMessage;
    if (trailingDraftMessage) {
      currentMessages[trailingDraftMessageIndex] = trailingDraftMessage;
    }
  }

  return { partialAssistantContent, trailingDraftMessage };
}

/** The error code of a stream error, when it has one. */
export function readStreamErrorCode(err: unknown): unknown {
  return err instanceof Error
    ? ((
        err as Error & {
          errorCode?: unknown;
          code?: unknown;
        }
      ).errorCode ??
        (
          err as Error & {
            errorCode?: unknown;
            code?: unknown;
          }
        ).code)
    : undefined;
}
