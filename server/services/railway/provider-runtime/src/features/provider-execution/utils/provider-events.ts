import type {
  AiExecution,
  AiExecutionEventPayload,
  AiExecutionStateChanges,
  AiRuntimeSourcePacket,
} from "../../core/types";
import { canonicalizeAiRuntimeReferenceHandlesInValue } from "../../core/utils/common-runtime-values";
import type { UpdateExecutionParams } from "../../provider-state/types";
import type { ExecutionAnswerStream } from "./execution-answer-stream";
import { mergeExecutionStateChanges } from "./execution-coordinator-helpers";
import type { ExecutionEventWriter } from "./execution-event-writer";
import { ProviderToolExecutionError } from "./execution-failure";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import type { ProviderExecutionSourceRegistry } from "./source-registry";

/** What the provider reported during one attempt, apart from its answer. */
export interface ProviderTurn {
  nativeSessionId?: string;
  stderrTail: string;
  providerErrorMessage: string;
  unresolvedToolCalls: Set<string>;
  toolNamesById: Map<string, string>;
}

export function createProviderTurn(nativeSessionId?: string): ProviderTurn {
  return {
    nativeSessionId,
    stderrTail: "",
    providerErrorMessage: "",
    unresolvedToolCalls: new Set(),
    toolNamesById: new Map(),
  };
}

export interface ProviderEventContext {
  execution: AiExecution;
  classifiesMessagePhases: boolean | undefined;
  turn: ProviderTurn;
  answer: ExecutionAnswerStream;
  events: ExecutionEventWriter;
  latency: Pick<ExecutionLatencyRecorder, "recordFirst">;
  sources: ProviderExecutionSourceRegistry;
  preparedSourceEffects: AiExecutionStateChanges;
  takeTransportFailure(): string | undefined;
  storage: { updateExecution(params: UpdateExecutionParams): Promise<unknown> };
}

type ToolCallCompleted = Extract<
  AiExecutionEventPayload,
  { type: "tool_call_completed" }
>;

/**
 * A failed tool result goes back to the model, which can correct its call.
 * Only a failure of the MCP transport itself ends the run.
 */
function getToolTransportFailure(
  payload: ToolCallCompleted,
  context: Pick<ProviderEventContext, "turn" | "takeTransportFailure">,
): ProviderToolExecutionError | undefined {
  const transportFailure =
    payload.result.status !== "completed"
      ? context.takeTransportFailure()
      : undefined;
  if (!transportFailure) return undefined;
  const failureMessage =
    payload.result.error?.message ??
    `Provider tool ${payload.result.toolCallId} ended with status ${payload.result.status}`;
  const toolName =
    context.turn.toolNamesById.get(payload.result.toolCallId) ?? "";
  return new ProviderToolExecutionError(
    /mcp/i.test(`${toolName} ${failureMessage}`) ? "mcp_failed" : "tool_failed",
    `${failureMessage} (${transportFailure})`,
  );
}

/** Tool calls and results name sources by their stored form, not by handle. */
function toClientPayload(
  payload: AiExecutionEventPayload,
  packets: AiRuntimeSourcePacket[],
): AiExecutionEventPayload {
  return payload.type === "tool_call_started"
    ? {
        ...payload,
        toolCall: canonicalizeAiRuntimeReferenceHandlesInValue(
          payload.toolCall,
          packets,
        ),
      }
    : payload.type === "tool_call_completed"
      ? {
          ...payload,
          result: canonicalizeAiRuntimeReferenceHandlesInValue(
            payload.result,
            packets,
          ),
        }
      : payload;
}

/** Applies the events of one provider frame, and publishes them to clients. */
export async function publishProviderEvents(
  payloads: AiExecutionEventPayload[],
  context: ProviderEventContext,
): Promise<void> {
  const { execution, turn, answer, events, sources } = context;
  for (const payload of payloads) {
    if (payload.type === "error") {
      turn.providerErrorMessage = payload.error.message;
      // Publish the error after credential capture and failure
      // classification so clients receive the durable outcome.
      continue;
    }
    if (payload.type === "reasoning_delta") {
      answer.appendReasoning(payload);
      continue;
    }
    let toolFailure: ProviderToolExecutionError | undefined;
    if (payload.type === "approval_requested") {
      await context.storage.updateExecution({
        userId: execution.userId,
        executionId: execution.id,
        status: "waiting_for_approval",
      });
      await events.append({ type: "status", status: "waiting_for_approval" });
    }
    if (payload.type === "tool_call_started") {
      turn.unresolvedToolCalls.add(payload.toolCall.id);
      turn.toolNamesById.set(payload.toolCall.id, payload.toolCall.name);
      answer.reset();
    } else if (payload.type === "tool_call_completed") {
      turn.unresolvedToolCalls.delete(payload.result.toolCallId);
      toolFailure = getToolTransportFailure(payload, context);
    }
    if (
      payload.type === "message_delta" ||
      payload.type === "message_completed"
    ) {
      if (payload.phase === "commentary") {
        if (payload.type === "message_completed" && payload.text.trim()) {
          events.appendLive({
            type: "activity",
            title: "Thinking",
            detail: payload.text,
          });
        }
        continue;
      }
      answer.startMessage(payload.messageId);
    }
    if (payload.type === "message_delta") {
      context.latency.recordFirst("first_native_delta_observed");
      answer.appendDelta(payload, context);
      continue;
    }
    if (payload.type === "message_completed") {
      answer.completeMessage(payload.text);
      continue;
    }
    let sourceAwarePayload = payload;
    if (
      payload.type === "tool_call_completed" &&
      payload.result.status === "completed"
    ) {
      answer.replaceSources(sources.packets);
      sourceAwarePayload = {
        ...payload,
        result: {
          ...payload.result,
          stateChanges: mergeExecutionStateChanges(
            payload.result.stateChanges,
            mergeExecutionStateChanges(
              context.preparedSourceEffects,
              sources.getCumulativeStateChanges(),
            ),
          ),
        },
      };
    }
    const clientPayload = toClientPayload(sourceAwarePayload, sources.packets);
    // Approval and artifact records must exist before clients
    // can act on them. Other events can be saved after delivery.
    if (
      clientPayload.type === "approval_requested" ||
      clientPayload.type === "artifact_created"
    ) {
      await events.append(clientPayload);
    } else {
      events.appendLive(clientPayload);
    }
    if (toolFailure) throw toolFailure;
  }
}
