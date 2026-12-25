import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import {
  getAgentChatState,
  type AgentChatState,
} from "../utils/agent-chat-state";
import type { AiExecution } from "@app/common/features/ai-runtime/services/types";
import {
  closeProviderIterator,
  createChatStreamSession,
  disposeChatStreamSession,
  readStreamTermination,
  type ActiveChatStreamSession,
} from "./chat-stream-lifecycle";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { reportChatError } from "./ai-chat-error-report";
import { syncAgentActivityClock } from "./ai-chat-agent-activity";

export type AIChatStreamSessionContext = Pick<
  AIChatOperationContext,
  "fields" | "getState" | "setState"
>;

export const USER_STOPPED_RESPONSE_MESSAGE = "Response stopped";

export function setActiveProviderExecution(
  ctx: AIChatStreamSessionContext,
  execution: AiExecution | undefined,
) {
  ctx.fields.activeProviderExecutionId = execution?.id;
  const supportsSteering = execution?.capabilities?.supportsSteering === true;
  if (supportsSteering !== ctx.getState().activeRunSupportsSteering) {
    ctx.setState({ activeRunSupportsSteering: supportsSteering });
  }
}

export function clearActiveProviderExecutionIfMatches(
  ctx: AIChatStreamSessionContext,
  executionId: string,
): void {
  if (ctx.fields.activeProviderExecutionId === executionId) {
    setActiveProviderExecution(ctx, undefined);
  }
}

export function createStreamSession(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getSignal" | "getState" | "setState"
  >,
  params: {
    threadId: string;
    isConversationRestart: boolean;
  },
): ActiveChatStreamSession {
  if (ctx.fields.activeStreamSession) {
    detachActiveStream(ctx);
  } else {
    ctx.fields.stoppingStreamSession = null;
  }
  const session = createChatStreamSession({
    requestId: ++ctx.fields.latestStreamRequestId,
    threadId: params.threadId,
    ownerViewSignal: ctx.getSignal(),
    isConversationRestart: params.isConversationRestart,
  });
  ctx.fields.activeStreamSession = session;
  return session;
}

export function isActiveStreamSession(
  ctx: Pick<AIChatOperationContext, "fields" | "getSignal" | "getState">,
  session: ActiveChatStreamSession,
): boolean {
  return (
    ctx.fields.activeStreamSession === session &&
    readStreamTermination(session) === null &&
    session.requestId === ctx.fields.latestStreamRequestId &&
    session.threadId === ctx.getState().threadId &&
    !ctx.getSignal().aborted &&
    session.ownerViewSignal === ctx.getSignal()
  );
}

export function ensureSessionActiveOrThrowStop(
  ctx: Pick<AIChatOperationContext, "fields" | "getSignal" | "getState">,
  session: ActiveChatStreamSession,
): boolean {
  const termination = readStreamTermination(session);
  if (termination === "explicit-stop") {
    throw new Error(USER_STOPPED_RESPONSE_MESSAGE);
  }
  return termination !== "view-release" && isActiveStreamSession(ctx, session);
}

export function canStoppedSessionUpdateView(
  ctx: Pick<AIChatOperationContext, "fields" | "getSignal">,
  session: ActiveChatStreamSession,
): boolean {
  return (
    ctx.fields.stoppingStreamSession === session &&
    readStreamTermination(session) === "explicit-stop" &&
    session.requestId === ctx.fields.latestStreamRequestId &&
    !ctx.getSignal().aborted &&
    session.ownerViewSignal === ctx.getSignal()
  );
}

export function clearStreamSessionIfMatches(
  ctx: Pick<AIChatOperationContext, "fields">,
  session: ActiveChatStreamSession,
): void {
  if (ctx.fields.activeStreamSession === session) {
    ctx.fields.activeStreamSession = null;
  }
  if (ctx.fields.stoppingStreamSession === session) {
    ctx.fields.stoppingStreamSession = null;
  }
}

export function disposeSession(
  ctx: Pick<AIChatOperationContext, "deps" | "fields">,
  session: ActiveChatStreamSession,
): void {
  closeProviderIteratorForSession(ctx, session);
  disposeChatStreamSession(session);
  clearStreamSessionIfMatches(ctx, session);
}

export function closeProviderIteratorForSession(
  ctx: Pick<AIChatOperationContext, "deps">,
  session: ActiveChatStreamSession,
): void {
  closeProviderIterator({
    session,
    onError: (error) =>
      reportChatError(ctx, error, {
        context: "AI chat stream shutdown failed",
        errorClass: "yellow",
      }),
  });
}

/** The cancellation has no page signal: it finishes also after the page closes. */
function runCancellation(
  ctx: Pick<AIChatOperationContext, "deps" | "getInputs" | "getSignal">,
  cancel: () => Promise<void>,
): Effect.Effect<void> {
  return Effect.tryPromise({
    try: cancel,
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportChatError(ctx, error, {
          context: "AI chat execution cancellation failed",
          errorClass: "red",
        });
        if (ctx.getSignal().aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        emitErrorToContentScript({
          logger: ctx.deps.services.logger,
          events: ctx.getInputs().events,
          message: `Failed to stop AI chat response: ${message}`,
        });
      }),
    ),
  );
}

const cancelExecutionDirect = (
  ctx: Pick<AIChatOperationContext, "deps" | "getInputs" | "getSignal">,
  executionId: string,
) =>
  runCancellation(ctx, () =>
    ctx.deps.bgModules.aiExecutions.cancelExecution(executionId),
  );

export function cancelExecutionForSession(
  ctx: Pick<AIChatOperationContext, "deps" | "getInputs" | "getSignal">,
  session: ActiveChatStreamSession,
  executionId: string,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    if (session.cancelledExecutionId === executionId) return Effect.void;
    session.cancelledExecutionId = executionId;
    return cancelExecutionDirect(ctx, executionId);
  });
}

/**
 * Detaches the active viewer stream without cancelling any submitted
 * provider execution. Used on view cleanup and thread switches.
 */
export function detachActiveStream(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getState" | "setState"
  >,
): void {
  ctx.fields.latestStreamRequestId++;
  const session = ctx.fields.activeStreamSession;
  ctx.fields.activeStreamSession = null;
  ctx.fields.stoppingStreamSession = null;
  setActiveProviderExecution(ctx, undefined);

  if (session) {
    session.termination = "view-release";
    session.preservePartialResponse = false;
    disposeChatStreamSession(session);
    closeProviderIteratorForSession(ctx, session);
  }

  if (
    ctx.getState().isStreaming ||
    ctx.getState().streamingMarkdown != null ||
    ctx.getState().streamingReasoning != null ||
    ctx.getState().streamingStage != null
  ) {
    ctx.setState({
      isStreaming: false,
      streamingMarkdown: null,
      streamingReasoning: null,
      streamingStage: null,
      ...(ctx.getState().loadState === "running"
        ? { loadState: "pristine" }
        : {}),
    });
  }
}

export function stopStream(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getInputs" | "getSignal" | "getState" | "setState"
  >,
  options?: { preservePartialResponse?: boolean },
): Promise<void> {
  const session = ctx.fields.activeStreamSession;
  const shouldPreservePartialResponse =
    options?.preservePartialResponse === true && ctx.getState().isStreaming;

  if (session == null && ctx.fields.stoppingStreamSession != null) {
    if (!shouldPreservePartialResponse) {
      ctx.fields.stoppingStreamSession = null;
      ctx.fields.latestStreamRequestId++;
      ctx.setState({
        isStreaming: false,
        streamingMarkdown: null,
        streamingReasoning: null,
        streamingStage: null,
      });
    }
    return Promise.resolve();
  }

  const activeRunId = ctx.getState().isStreaming
    ? ctx.getState().run?.id
    : undefined;
  const activeProviderExecutionId =
    session?.providerExecutionId ?? ctx.fields.activeProviderExecutionId;
  const isPreparingSubmission =
    ctx.getState().isStreaming &&
    !session?.streamStarted &&
    !activeRunId &&
    !activeProviderExecutionId;

  ctx.fields.activeStreamSession = null;
  setActiveProviderExecution(ctx, undefined);

  if (session) {
    session.termination = "explicit-stop";
    session.preservePartialResponse = shouldPreservePartialResponse;
    ctx.fields.stoppingStreamSession =
      shouldPreservePartialResponse && !isPreparingSubmission ? session : null;
    if (!shouldPreservePartialResponse) {
      ctx.fields.latestStreamRequestId++;
    }
  } else {
    ctx.fields.stoppingStreamSession = null;
    ctx.fields.latestStreamRequestId++;
  }

  if (isPreparingSubmission) {
    const agentChat: AgentChatState = {
      ...getAgentChatState(ctx.getState()),
      connectionStatus: "idle",
      activityCompletedAt: new Date().toISOString(),
    };
    syncAgentActivityClock(ctx, agentChat);
    const messages = [...ctx.getState().messages];
    const assistantIndex = messages.length - 2;
    if (
      shouldPreservePartialResponse &&
      !session?.isConversationRestart &&
      messages[assistantIndex]
    ) {
      messages[assistantIndex] = {
        ...messages[assistantIndex],
        llmMessage: {
          role: "assistant",
          content: "",
        },
        error: USER_STOPPED_RESPONSE_MESSAGE,
      };
    }
    ctx.setState({ ...agentChat, messages, loadState: "pristine" });
  }

  if (!shouldPreservePartialResponse || isPreparingSubmission) {
    ctx.setState({
      isStreaming: false,
      streamingMarkdown: null,
      streamingReasoning: null,
      streamingStage: null,
    });
  }

  if (session) {
    disposeChatStreamSession(session);
    closeProviderIteratorForSession(ctx, session);
  }

  if (!activeProviderExecutionId) {
    const submittedExecutionId = session?.submittedExecutionId;
    if (!submittedExecutionId) return Promise.resolve();
    return runBoundaryEffect(
      runCancellation(ctx, () =>
        ctx.deps.bgModules.aiChat.stopProviderRuntimeChat(submittedExecutionId),
      ),
    );
  }
  return runBoundaryEffect(
    session
      ? cancelExecutionForSession(ctx, session, activeProviderExecutionId)
      : cancelExecutionDirect(ctx, activeProviderExecutionId),
  );
}
