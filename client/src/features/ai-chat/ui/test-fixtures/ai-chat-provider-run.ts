import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionEventPayload,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";
import { toAgentRunEvent } from "@app/common/features/core/utils/agent-actions/agent-run-bridge";
import { createServerStorage } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  buildExecution,
  buildPersistedSteveJobsThread,
} from "./ai-chat-stream-lifecycle-fixtures";

export type ProviderRun = ReturnType<typeof createProviderRun>;

const toCommonJson = (value: unknown): CommonJson =>
  JSON.parse(JSON.stringify(value));

/** The chat rows of a run: the question, its events and, at the end, the answer. */
function buildRunMessages({
  execution,
  threadId,
  answer,
  events,
}: {
  execution: AiExecution;
  threadId: string;
  answer: string;
  events: AiExecutionEvent[];
}) {
  const row = {
    threadId,
    resourceId: execution.userId,
    createdAt: execution.createdAt,
  };
  const turn = (role: "user" | "assistant", text: string) => ({
    ...row,
    id: `${execution.id}:${role}`,
    role,
    type: "text",
    content: {
      format: 2,
      parts: [{ type: "text", text }],
      metadata: {
        memex: {
          llm_message: { role, content: text },
          agent_run_id: execution.id,
          visibility: "conversation",
        },
      },
    },
  });
  const { input } = execution.request;
  return [
    turn("user", input.type === "text" ? input.text : ""),
    ...events.flatMap((event) => {
      const runEvent = toAgentRunEvent(execution, event);
      if (!runEvent) return [];
      return {
        ...row,
        id: `run:${execution.id}:event:${runEvent.eventIndex}`,
        role: runEvent.eventType === "error" ? "assistant" : "signal",
        type: runEvent.eventType === "error" ? "text" : "signal",
        content: {
          format: 2,
          parts: [{ type: "data-agent-event", event: runEvent }],
          metadata: {
            memex: {
              agent_run_id: execution.id,
              agent_event_id: runEvent.id,
              agent_event_index: runEvent.eventIndex,
              event_type: runEvent.eventType,
              visibility: "internal",
            },
          },
        },
      };
    }),
    ...(answer ? [turn("assistant", answer)] : []),
  ];
}

/**
 * A run on the provider runtime server. The test writes its answer. As on the
 * server, each connection gets all events from the first one, and the chat
 * gets the answer when the run ends.
 */
export function createProviderRun(request: AiExecutionStartRequest) {
  const execution: AiExecution = buildExecution(request, crypto.randomUUID());
  execution.createdAt = execution.updatedAt = new Date().toISOString();
  const threadId = String(request.metadata?.memexThreadId);
  const events: AiExecutionEvent[] = [];
  const connections = new Set<ReadableStreamDefaultController<string>>();
  let text = "";
  const encode = (event: AiExecutionEvent) => JSON.stringify(event) + "\n";
  const emit = (payload: AiExecutionEventPayload) => {
    const sequence = events.length + 1;
    const event = {
      ...payload,
      version: 1,
      id: `${execution.id}:event:${sequence}`,
      executionId: execution.id,
      sequence,
      occurredAt: new Date().toISOString(),
      provider: execution.provider,
    } as AiExecutionEvent;
    events.push(event);
    for (const connection of connections) connection.enqueue(encode(event));
  };
  /** Writes the rows of the chat that the server writes at this moment. */
  const save = async () => {
    const { aiChat } = createServerStorage();
    const chat = { userId: request.userId, threadId };
    const { agent_state, title, message_schema_version } =
      buildPersistedSteveJobsThread();
    if (!(await aiChat.getThreadEntityForUser(request.userId, threadId))) {
      await aiChat.persistThreadState({
        ...chat,
        metadata: toCommonJson({
          title,
          message_schema_version,
          agent_state: { ...agent_state, revision: 0 },
        }),
        expectedRevision: 0,
        createdAt: execution.createdAt,
        idempotencyKey: crypto.randomUUID(),
      });
    }
    await aiChat.persistThreadMessages({
      ...chat,
      messages: toCommonJson(
        buildRunMessages({
          execution,
          threadId,
          answer: execution.status === "completed" ? text : "",
          events,
        }),
      ),
    });
  };
  const end = async (
    status: "completed" | "cancelled",
    payload: AiExecutionEventPayload,
  ) => {
    execution.status = status;
    emit(payload);
    await save();
    for (const connection of connections) connection.close();
    connections.clear();
  };
  return {
    execution,
    request,
    threadId,
    save,
    /** How many views read the events of the run now. */
    connectionCount: () => connections.size,
    connect: (signal?: AbortSignal | null) => {
      let connection: ReadableStreamDefaultController<string>;
      const leave = () => connections.delete(connection);
      signal?.addEventListener("abort", leave, { once: true });
      const answer = new ReadableStream<string>({
        start: (controller) => {
          connection = controller;
          for (const event of events) controller.enqueue(encode(event));
          if (["completed", "cancelled"].includes(execution.status))
            controller.close();
          else connections.add(controller);
        },
        cancel: () => void leave(),
      });
      return new Response(answer.pipeThrough(new TextEncoderStream()));
    },
    write: async (part: string) => {
      text += part;
      emit({
        type: "message_delta",
        messageId: `${execution.id}:reply`,
        text: part,
      });
    },
    steer: (steer: string) =>
      emit({
        type: "user_message",
        messageId: crypto.randomUUID(),
        input: { type: "text", text: steer },
      }),
    finish: () =>
      end("completed", {
        type: "completed",
        result: {
          version: 1,
          executionId: execution.id,
          status: "completed",
          output: { type: "text", text },
          citations: [],
          artifacts: [],
          stateChanges: {},
        },
      }),
    cancel: () =>
      end("cancelled", {
        type: "error",
        error: {
          code: "cancelled",
          message: "Execution cancelled",
          retryable: false,
        },
      }),
  };
}
