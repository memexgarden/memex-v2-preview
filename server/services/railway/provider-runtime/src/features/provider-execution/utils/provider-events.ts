import { Effect } from "effect";
import type {
  AiExecution,
  AiExecutionEventPayload,
  AiExecutionStateChanges,
  AiRuntimeSourcePacket,
} from "../../core/types";
import { canonicalizeAiRuntimeReferenceHandlesInValue } from "../../core/utils/common-runtime-values";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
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
  /** Set from the error code. Words such as "401" in the text must not decide. */
  toolsUnreachable: boolean;
  unresolvedToolCalls: Set<string>;
  toolNamesById: Map<string, string>;
}

export function createProviderTurn(nativeSessionId?: string): ProviderTurn {
  return {
    nativeSessionId,
    stderrTail: "",
    providerErrorMessage: "",
    toolsUnreachable: false,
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
  storage: Pick<AiRuntimeStorageInterface, "updateExecution">;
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
  // Codex gives the kind of the tool in a field. The others only name the tool.
  const isMcpTool =
    payload.result.error?.code === "mcp_failed" ||
    /mcp/i.test(`${toolName} ${failureMessage}`);
  return new ProviderToolExecutionError(
    isMcpTool ? "mcp_failed" : "tool_failed",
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
export function publishProviderEvents(
  payloads: AiExecutionEventPayload[],
  context: ProviderEventContext,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    for (const payload of payloads) {
      if (payload.type === "approval_requested") {
        yield* saveWaitingForApproval(context);
      }
      const unsaved = yield* Effect.try({
        try: () => applyProviderEvent(payload, context),
        catch: (error) => error,
      });
      if (unsaved) {
        yield* context.events.append(unsaved);
      }
    }
  });
}

function saveWaitingForApproval(
  context: Pick<ProviderEventContext, "execution" | "events" | "storage">,
): Effect.Effect<void, unknown> {
  const { execution, events, storage } = context;
  return Effect.gen(function* () {
    yield* storage.updateExecution({
      userId: execution.userId,
      executionId: execution.id,
      status: "waiting_for_approval",
    });
    yield* events.append({ type: "status", status: "waiting_for_approval" });
  });
}

/** Returns the event when clients can get it only after its save. */
function applyProviderEvent(
  payload: AiExecutionEventPayload,
  context: ProviderEventContext,
): AiExecutionEventPayload | undefined {
  const { turn, answer, events, sources } = context;
  if (payload.type === "error") {
    turn.providerErrorMessage = payload.error.message;
    turn.toolsUnreachable = payload.error.code === "mcp_failed";
    // Publish the error after credential capture and failure
    // classification so clients receive the durable outcome.
    return undefined;
  }
  if (payload.type === "reasoning_delta") {
    answer.appendReasoning(payload);
    return undefined;
  }
  let toolFailure: ProviderToolExecutionError | undefined;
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
      return undefined;
    }
    answer.startMessage(payload.messageId);
  }
  if (payload.type === "message_delta") {
    context.latency.recordFirst("first_native_delta_observed");
    answer.appendDelta(payload, context);
    return undefined;
  }
  if (payload.type === "message_completed") {
    answer.completeMessage(payload.text);
    return undefined;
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
    return clientPayload;
  }
  events.appendLive(clientPayload);
  if (toolFailure) throw toolFailure;
  return undefined;
}
