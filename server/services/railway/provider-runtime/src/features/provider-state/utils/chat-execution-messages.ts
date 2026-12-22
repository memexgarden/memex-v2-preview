import type { AgentRunEvent } from "@app/common/features/agent-runs/types";
import type {
  ChatMessageEntity,
  ChatMessageJsonValue,
} from "@app/common/features/page-interactions/types";
import { convertMarkdownToEditorContent } from "@app/common/features/ai-chat/utils/markdown-to-editor-content";
import { applyCitationRootFallbacks } from "@app/common/features/ai-chat/utils/citation-root-fallback";
import type { AiExecutionEvent } from "../../core/types";
import { toAgentRunEvent } from "../../core/utils/common-runtime-values";
import type { ChatExecutionMessagesParams } from "../types";
import { getRecord } from "./ai-runtime-rows";

function createAgentRunEventMessage(
  event: AgentRunEvent,
  threadId: string,
): ChatMessageEntity {
  const text =
    typeof event.payload.text === "string"
      ? event.payload.text
      : typeof event.payload.message === "string"
        ? event.payload.message
        : "";
  const isError = event.eventType === "error";
  const errorCode =
    isError && typeof event.payload.errorCode === "string"
      ? event.payload.errorCode
      : undefined;
  // A user-stopped run also ends with an error event, but it is not a
  // failure the conversation should show.
  const isConversationError = isError && errorCode !== "cancelled";
  const isToolStart = event.eventType === "tool_call_started";
  const isToolCompletion = event.eventType === "tool_call_completed";

  return {
    id: `run:${event.agentRunId}:event:${event.eventIndex}`,
    role: isError ? "assistant" : "signal",
    type: isError
      ? "text"
      : isToolStart
        ? "tool-call"
        : isToolCompletion
          ? "tool-result"
          : "signal",
    createdAt: event.createdAt,
    threadId,
    resourceId: event.userId,
    content: {
      format: 2,
      parts: [
        { type: "text", text },
        {
          type: "data-agent-event",
          event: event as unknown as ChatMessageJsonValue,
        },
      ],
      metadata: {
        memex: {
          agent_run_id: event.agentRunId,
          agent_event_id: event.id,
          agent_event_index: event.eventIndex,
          event_type: event.eventType,
          visibility: isConversationError ? "conversation" : "internal",
          ...(isConversationError
            ? {
                error: text,
                ...(errorCode ? { error_code: errorCode } : {}),
              }
            : {}),
          ...(isToolStart || isToolCompletion
            ? {
                tool_name:
                  typeof event.payload.toolName === "string"
                    ? event.payload.toolName
                    : undefined,
                tool_payload: event.payload as ChatMessageJsonValue,
              }
            : {
                payload: event.payload as ChatMessageJsonValue,
              }),
        },
      },
    },
  };
}

/**
 * The messages that one execution adds to its chat: the user's message, its
 * stored events and, when it has text, the answer.
 */
export function buildChatExecutionMessages(
  params: Omit<ChatExecutionMessagesParams, "session"> & {
    storedExecutionEvents: AiExecutionEvent[];
  },
) {
  const { threadId, storedExecutionEvents } = params;
  const inputText =
    params.execution.request.input.type === "text"
      ? params.execution.request.input.text
      : JSON.stringify(params.execution.request.input.value);
  const lastStoredEvent = storedExecutionEvents.at(-1);
  const hasStoredCompletion = storedExecutionEvents.some(
    (event) => event.type === "completed",
  );
  const terminalEvents: AiExecutionEvent[] =
    params.result && !hasStoredCompletion
      ? [
          {
            version: 1,
            id: `provider-completed:${params.execution.id}`,
            executionId: params.execution.id,
            sequence: (lastStoredEvent?.sequence ?? 0) + 1,
            occurredAt: new Date().toISOString(),
            provider: params.execution.provider,
            type: "completed",
            result: params.result,
          },
        ]
      : [];
  const eventMessages = [...storedExecutionEvents, ...terminalEvents]
    .map((event) => toAgentRunEvent(params.execution, event))
    .filter((event): event is AgentRunEvent => event != null)
    .map((event) => createAgentRunEventMessage(event, threadId));
  const initialReferenceIds = [
    ...new Set(
      params.execution.request.sourcePackets
        .map((source) => source.metadata?.rootContentEntityId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const citedReferenceIds = [
    ...new Set(
      (params.result?.citations ?? []).flatMap((citation) => {
        const rootId = citation.metadata?.rootContentEntityId;
        return typeof rootId === "string" ? [rootId] : [];
      }),
    ),
  ];
  const citationRootByContentId = new Map<string, string>();
  for (const citation of params.result?.citations ?? []) {
    const citationId = citation.metadata?.contentEntityId;
    const rootId = citation.metadata?.rootContentEntityId;
    if (typeof citationId === "string" && typeof rootId === "string") {
      citationRootByContentId.set(citationId, rootId);
    }
  }
  const assistantEditorContent = params.assistantText.trim()
    ? (JSON.parse(
        JSON.stringify({
          type: "doc",
          content: convertMarkdownToEditorContent(params.assistantText, {
            referenceNodeFormat: "storage",
          }).map((node) =>
            applyCitationRootFallbacks(node, citationRootByContentId),
          ),
        }),
      ) as ChatMessageJsonValue)
    : undefined;
  const message = (
    role: "user" | "assistant",
    text: string,
    createdAtOffset: number,
    referenceContentEntityIds: string[],
    editorContent?: ChatMessageJsonValue,
    reasoningText?: string,
  ) => ({
    id: `${params.execution.id}:${role}`,
    role,
    type: "text",
    createdAt: new Date(
      Date.parse(params.execution.createdAt) + createdAtOffset,
    ).toISOString(),
    threadId,
    resourceId: params.execution.userId,
    content: {
      format: 2,
      parts: [
        ...(reasoningText?.trim()
          ? [{ type: "reasoning", text: reasoningText }]
          : []),
        { type: "text", text },
      ],
      metadata: {
        memex: {
          llm_message: { role, content: text },
          agent_run_id: params.execution.id,
          visibility: "conversation",
          reference_content_entity_ids: referenceContentEntityIds,
          ...(editorContent ? { editor_content: editorContent } : {}),
        },
      },
    },
  });
  return [
    message("user", inputText, 0, initialReferenceIds),
    ...eventMessages,
    ...(params.assistantText.trim()
      ? [
          message(
            "assistant",
            params.assistantText,
            1,
            citedReferenceIds,
            assistantEditorContent,
            params.reasoningText,
          ),
        ]
      : []),
  ];
}

export function getConversationTurnText(content: unknown): string {
  const record = getRecord(content);
  const llmContent = getRecord(
    getRecord(getRecord(record.metadata).memex).llm_message,
  ).content;
  if (typeof llmContent === "string" && llmContent.trim()) {
    return llmContent.trim();
  }
  const parts = Array.isArray(record.parts) ? record.parts : [];
  return parts
    .map((part) => getRecord(part))
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => String(part.text))
    .join("\n")
    .trim();
}
