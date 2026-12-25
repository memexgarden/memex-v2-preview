import { Effect, Option } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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

type AIChatStopContext = Pick<
  AIChatOperationContext,
  "deps" | "fields" | "getSignal" | "getState" | "setState"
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
  dismissStopError(ctx);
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

/**
 * Gives none when the background or the server did not accept the request. It
 * has no page signal: it finishes also after the page closes.
 */
function requestStop<A>(
  ctx: Pick<AIChatOperationContext, "deps">,
  request: () => Promise<A>,
): Effect.Effect<Option.Option<A>> {
  return Effect.tryPromise({
    try: request,
    catch: (error) => error,
  }).pipe(
    Effect.asSome,
    Effect.catch((error) =>
      Effect.sync(() => {
        reportChatError(ctx, error, {
          context: "AI chat execution cancellation failed",
          errorClass: "red",
        });
        return Option.none();
      }),
    ),
  );
}

/** Gives false when the server did not accept the cancellation. */
const cancelExecutionDirect = (
  ctx: Pick<AIChatOperationContext, "deps">,
  executionId: string,
) =>
  Effect.map(
    requestStop(ctx, () =>
      ctx.deps.bgModules.aiExecutions.cancelExecution(executionId),
    ),
    Option.isSome,
  );

/** Gives true when the background had not started the run, and now does not. */
const preventStart = (
  ctx: Pick<AIChatOperationContext, "deps">,
  executionId: string,
) =>
  requestStop(ctx, () =>
    ctx.deps.bgModules.aiChat.stopProviderRuntimeChat(executionId),
  );

export function cancelExecutionForSession(
  ctx: Pick<AIChatOperationContext, "deps">,
  session: ActiveChatStreamSession,
  executionId: string,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    if (session.cancelledExecutionId === executionId) return Effect.void;
    session.cancelledExecutionId = executionId;
    return Effect.asVoid(cancelExecutionDirect(ctx, executionId));
  });
}

export function dismissStopError(
  ctx: Pick<AIChatOperationContext, "setState">,
): void {
  ctx.setState({ hasStopFailed: false });
}

/**
 * Stops a message that the background has. A message that it still prepares
 * does not start. For a started run the reply stays open until the server
 * accepts the stop, so a failed stop leaves the reply and its Stop button.
 * Another press asks the server again, which stops a run only once.
 */
function stopSubmittedReply(
  ctx: AIChatStopContext,
  session: ActiveChatStreamSession,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    session.isStopRequested = true;
    dismissStopError(ctx);
    let isAccepted = false;
    const { submittedExecutionId } = session;
    if (submittedExecutionId && !session.providerExecutionId) {
      const answer = yield* preventStart(ctx, submittedExecutionId);
      if (Option.isNone(answer)) return showStopResult(ctx, session, false);
      isAccepted = answer.value;
    }
    if (!isAccepted) {
      const isStarted = session.providerExecutionId !== undefined;
      const started = yield* Effect.tryPromise(
        async () => session.startedChat,
      ).pipe(
        // The reply shows that its start failed.
        Effect.orElseSucceed(() => null),
      );
      const executionId = started?.execution.id;
      if (!executionId) return;
      // An earlier press waited for the same start, and has asked by now.
      if (!isStarted && session.cancelledExecutionId === executionId) return;
      session.cancelledExecutionId = executionId;
      session.unansweredStops += 1;
      isAccepted = yield* cancelExecutionDirect(ctx, executionId);
      session.unansweredStops -= 1;
      if (!isAccepted) {
        // The server can still accept the other request. Its answer decides.
        if (session.unansweredStops > 0) return;
        session.cancelledExecutionId = undefined;
      }
    }
    showStopResult(ctx, session, isAccepted);
  });
}

function showStopResult(
  ctx: AIChatStopContext,
  session: ActiveChatStreamSession,
  isAccepted: boolean,
): void {
  if (!isActiveStreamSession(ctx, session)) return;
  if (isAccepted) endStoppedStream(ctx);
  else ctx.setState({ hasStopFailed: true });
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
  ctx: AIChatStopContext,
  options?: { preservePartialResponse?: boolean },
): Promise<void> {
  const session = ctx.fields.activeStreamSession;
  const shouldPreservePartialResponse =
    options?.preservePartialResponse === true && ctx.getState().isStreaming;
  if (shouldPreservePartialResponse && session?.startedChat) {
    return runBoundaryEffect(stopSubmittedReply(ctx, session));
  }
  return runBoundaryEffect(endStream(ctx, shouldPreservePartialResponse));
}

/**
 * The server has stopped the reply, so no run is left to cancel: keeps what
 * came, and says so.
 */
export function endStoppedStream(ctx: AIChatStopContext): void {
  endStream(ctx, true);
}

/** Ends the reply in the view. Returns the cancellation of its run. */
function endStream(
  ctx: AIChatStopContext,
  shouldPreservePartialResponse: boolean,
): Effect.Effect<void> {
  const session = ctx.fields.activeStreamSession;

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
    return Effect.void;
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

  if (activeProviderExecutionId) {
    return session
      ? cancelExecutionForSession(ctx, session, activeProviderExecutionId)
      : Effect.asVoid(cancelExecutionDirect(ctx, activeProviderExecutionId));
  }
  return session?.submittedExecutionId
    ? Effect.asVoid(preventStart(ctx, session.submittedExecutionId))
    : Effect.void;
}
