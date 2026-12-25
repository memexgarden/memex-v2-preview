import { Effect } from "effect";
import type { AIChatStreamEvent } from "../logic/types";
import type {
  AiExecution,
  AiExecutionEvent,
} from "@app/common/features/ai-runtime/services/types";
import { toAgentRunEvent } from "@app/common/features/core/utils/agent-actions/agent-run-bridge";
import {
  consumeAsyncIterableEffect,
  readStreamTermination,
  type ActiveChatStreamSession,
} from "./chat-stream-lifecycle";
import { AUTHENTICATION_REQUIRED_ERROR_CODE } from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  addSteeredMessage,
  applyAgentStreamMessage,
} from "./ai-chat-agent-activity";
import {
  USER_STOPPED_RESPONSE_MESSAGE,
  clearActiveProviderExecutionIfMatches,
  closeProviderIteratorForSession,
  endStoppedStream,
  ensureSessionActiveOrThrowStop,
} from "./ai-chat-stream-sessions";

export type AIChatProviderRunContext = Pick<
  AIChatOperationContext,
  "deps" | "fields" | "getInputs" | "getSignal" | "getState" | "setState"
>;

export interface AIChatReplyCallbacks {
  onExecutionAccepted: (execution: AiExecution) => void;
  onEvent: (event: AIChatStreamEvent) => void;
}

export const responseStopped = Effect.suspend(() =>
  Effect.fail(new Error(USER_STOPPED_RESPONSE_MESSAGE)),
);

export function ensureSessionActive(
  ctx: Pick<AIChatOperationContext, "fields" | "getSignal" | "getState">,
  session: ActiveChatStreamSession,
): Effect.Effect<boolean, unknown> {
  return Effect.try({
    try: () => ensureSessionActiveOrThrowStop(ctx, session),
    catch: (error) => error,
  });
}

function followExecution(
  ctx: Pick<AIChatOperationContext, "deps">,
  session: ActiveChatStreamSession,
  {
    executionId,
    onEvent,
  }: {
    executionId: string;
    onEvent: (event: AiExecutionEvent) => "stop" | void;
  },
): Effect.Effect<"completed" | "interrupted", unknown> {
  return consumeAsyncIterableEffect({
    iterable: ctx.deps.bgModules.aiExecutions.streamExecution(
      executionId,
      {},
      { timeoutMs: 0, signal: session.viewSignal },
    ),
    signal: session.viewSignal,
    onIterator: (iterator) => {
      session.providerIterator = iterator;
    },
    onItem: onEvent,
  });
}

/**
 * Shows the reply of a run from its first event, so a view that connects
 * later shows the same as the view that sent the message.
 */
export function followProviderRun(
  ctx: AIChatProviderRunContext,
  session: ActiveChatStreamSession,
  {
    execution,
    completion,
    onEvent,
    onFirstToken,
  }: {
    execution: AiExecution;
    completion: Extract<AIChatStreamEvent, { type: "complete" }>;
    onEvent: (event: AIChatStreamEvent) => void;
    onFirstToken?: () => void;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const emit = (event: AIChatStreamEvent) =>
      Effect.try({ try: () => onEvent(event), catch: (error) => error });
    let completed = false;
    let canPause = false;
    let hasProviderError = false;
    let streamedText = "";
    const handleProviderEvent = (event: AiExecutionEvent): "stop" | void => {
      if (!ensureSessionActiveOrThrowStop(ctx, session)) {
        return "stop";
      }
      if (event.type === "error" && event.error.code === "cancelled") {
        // The user stopped the run, here or in another tab. The reply can end
        // before the answer to the Stop arrives.
        session.cancelledExecutionId = execution.id;
        endStoppedStream(ctx);
        return "stop";
      }
      const agentRunEvent = toAgentRunEvent(execution, event);
      if (agentRunEvent) {
        applyAgentStreamMessage(ctx, { event: agentRunEvent });
      }
      if (event.type === "user_message" && event.input.type === "text") {
        addSteeredMessage(ctx, String(completion.assistantMessageId), {
          id: event.id,
          text: event.input.text,
        });
        return;
      }
      if (event.type === "reasoning_delta" && event.text) {
        onEvent({ type: "reasoning", content: event.text });
        return;
      }
      if (event.type === "message_delta" && event.text) {
        if (!streamedText) onFirstToken?.();
        streamedText += event.text;
        ctx.setState({ connectionStatus: "streaming" });
        onEvent({ type: "content", content: event.text });
        return;
      }
      if (event.type === "message_reset") {
        if (streamedText) {
          streamedText = "";
          onEvent({ type: "reset" });
        }
        return;
      }
      if (event.type === "message_completed" && event.text) {
        completed = true;
        if (!streamedText) {
          onFirstToken?.();
          streamedText = event.text;
          onEvent({ type: "content", content: event.text });
        } else if (streamedText !== event.text) {
          streamedText = event.text;
          onEvent({ type: "reset" });
          onEvent({ type: "content", content: event.text });
        }
        clearActiveProviderExecutionIfMatches(ctx, execution.id);
        ctx.fields.lastAuthFailureProvider = null;
        ctx.setState({ connectionStatus: "idle" });
        onEvent(completion);
        return "stop";
      }
      if (event.type === "approval_requested") {
        canPause = true;
        ctx.fields.providerApprovalExecutionIds.set(
          event.approval.id,
          execution.id,
        );
        return;
      }
      if (event.type === "input_requested") {
        canPause = true;
        onEvent({
          type: "content",
          content: event.request.question,
        });
        return;
      }
      if (event.type === "error") {
        hasProviderError = true;
        clearActiveProviderExecutionIfMatches(ctx, execution.id);
        if (event.error.code === AUTHENTICATION_REQUIRED_ERROR_CODE) {
          ctx.fields.lastAuthFailureProvider = execution.provider;
        }
        onEvent({
          error: event.error.message,
          ...(event.error.code ? { errorCode: event.error.code } : {}),
        });
        return;
      }
      if (event.type === "completed") {
        completed = true;
        clearActiveProviderExecutionIfMatches(ctx, execution.id);
        ctx.fields.lastAuthFailureProvider = null;
        onEvent(completion);
      }
    };
    const streamOutcome = yield* followExecution(ctx, session, {
      executionId: execution.id,
      onEvent: handleProviderEvent,
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          closeProviderIteratorForSession(ctx, session);
          clearActiveProviderExecutionIfMatches(ctx, execution.id);
        }),
      ),
    );
    if (
      streamOutcome === "interrupted" ||
      !(yield* ensureSessionActive(ctx, session))
    ) {
      if (readStreamTermination(session) === "explicit-stop") {
        return yield* responseStopped;
      }
      return;
    }
    if (!completed && !canPause && !hasProviderError) {
      yield* emit({
        error:
          "Provider runtime stream ended before a terminal event. Please retry.",
      });
    } else if (!completed && canPause) {
      yield* emit(completion);
    }
  });
}
