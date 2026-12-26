import { Effect, Option } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { toAgentRun } from "@app/common/features/core/utils/agent-actions/agent-run-bridge";
import {
  getChatMessageMemexMetadata,
  isChatMessageConversationVisible,
  type LegacyChatMessageEntity as ChatMessageEntity,
} from "@app/common/features/ai-chat/types";
import type {
  AiExecution,
  AiExecutionStatus,
} from "@app/common/features/ai-runtime/services/types";
import type {
  ChatThreadEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { getMemexSourcePacketMetadata } from "@app/common/features/core/utils/ai/memex-source-packets";
import {
  createInitialAgentChatState,
  getAgentChatState,
} from "../utils/agent-chat-state";
import { EMPTY_DOC } from "./chat-content-helpers";
import {
  initializeCopyMenuStates,
  initializeEditModes,
  initializeSearchStates,
  initializeTagPickerStates,
} from "./chat-message-helpers";
import { viewerTaskEffect } from "./chat-stream-lifecycle";
import { applyAgentStreamMessage } from "./ai-chat-agent-activity";
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { followProviderRun } from "./ai-chat-provider-run-reply";
import {
  performStreamWithSessionEffect,
  type AIChatStreamResponseContext,
} from "./ai-chat-stream-response";
import {
  createStreamSession,
  setActiveProviderExecution,
} from "./ai-chat-stream-sessions";
import { getLiveGlobalState } from "./ai-chat-view-source";

/**
 * A run can complete after the read of its thread, so its stream then gives
 * the whole answer. A run that waits for the user stays as it is stored.
 */
const FOLLOWED_STATUSES: ReadonlySet<AiExecutionStatus> = new Set([
  "queued",
  "starting",
  "running",
  "checkpointing",
  "completed",
]);

/** The server stores the answer and the last event of a run when it ends. */
export function findUnansweredMessage(
  thread: ChatThreadEntity,
): { messageId: string; executionId: string } | undefined {
  const message = thread.messages.findLast(isChatMessageConversationVisible);
  if (message?.role !== "user") return undefined;
  const executionId = getChatMessageMemexMetadata(message)?.agent_run_id;
  if (!executionId) return undefined;
  const hasEnded = thread.messages.some((candidate) => {
    const metadata = getChatMessageMemexMetadata(candidate);
    return (
      metadata?.agent_run_id === executionId &&
      (metadata.event_type === "completed" || metadata.event_type === "error")
    );
  });
  return hasEnded ? undefined : { messageId: message.id, executionId };
}

/**
 * Connects a thread that has just loaded to its run, when the run still goes
 * on. It ends with the thread, the account or the chat.
 */
export function followStoredRun(
  ctx: AIChatStreamResponseContext,
  thread: ChatThreadEntity,
): void {
  if (thread.user_id !== getLiveGlobalState(ctx).user?.id) return;
  const unanswered = findUnansweredMessage(thread);
  if (!unanswered) return;
  const { messageId, executionId } = unanswered;
  void runBoundaryEffect(
    Effect.gen(function* () {
      const signal = ctx.fields.threadReads;
      const requestId = ctx.fields.latestStreamRequestId;
      const read = yield* viewerTaskEffect(
        signal,
        Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.aiExecutions.getExecution(executionId, {
              signal,
            }),
          catch: (error) => error,
        }),
      );
      // A message sent during the read has its own run.
      if (
        Option.isNone(read) ||
        requestId !== ctx.fields.latestStreamRequestId ||
        !FOLLOWED_STATUSES.has(read.value.status)
      ) {
        return;
      }
      yield* showRunningReply(ctx, { execution: read.value, messageId });
    }).pipe(
      Effect.catchDefect(Effect.fail),
      Effect.catch((error) =>
        Effect.sync(() =>
          reportChatError(ctx, error, {
            context: "AI chat could not connect to a running reply",
            errorClass: "yellow",
          }),
        ),
      ),
    ),
  );
}

function showRunningReply(
  ctx: AIChatStreamResponseContext,
  { execution, messageId }: { execution: AiExecution; messageId: string },
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const { messages, threadId } = ctx.getState();
    const draft = messages.at(-1);
    const userMessage = messages.at(-2);
    if (!threadId || !draft || userMessage?.persistedMessageId !== messageId) {
      return Effect.void;
    }

    // The draft keeps its ID, and so its editor with the focus of the user.
    const reply: ChatMessageEntity = {
      id: Number(draft.id) - 1,
      content: EMPTY_DOC,
    };
    const nextMessages = [...messages.slice(0, -1), reply, draft];
    const session = createStreamSession(ctx, {
      threadId,
      isConversationRestart: false,
    });
    ctx.setState({
      messages: nextMessages,
      loadState: "running",
      isStreaming: true,
      streamingStage: "getting-answers",
      editModes: initializeEditModes(nextMessages),
      isSearchOpen: initializeSearchStates(nextMessages),
      isTagPickerOpen: initializeTagPickerStates(nextMessages),
      isCopyMenuOpen: initializeCopyMenuStates(nextMessages),
      ...getAgentChatState(createInitialAgentChatState()),
    });

    return performStreamWithSessionEffect(ctx, session, {
      request: {
        threadId,
        messageId: userMessage.id,
        editorContentJson: userMessage.content,
      },
      runReply: ({ onExecutionAccepted, onEvent }) =>
        Effect.gen(function* () {
          session.providerExecutionId = execution.id;
          session.startedChat = Promise.resolve({ execution });
          setActiveProviderExecution(ctx, execution);
          applyAgentStreamMessage(ctx, { run: toAgentRun(execution) });
          onExecutionAccepted(execution);
          const references = yield* readRunReferences(ctx, execution);
          yield* Effect.try({
            try: () => onEvent({ type: "references", references }),
            catch: (error) => error,
          });
          yield* followProviderRun(ctx, session, {
            execution,
            completion: {
              type: "complete",
              threadId,
              assistantMessageId: reply.id,
              nextDraftMessageId: draft.id,
              hydratedUserContentEntityIds: [],
            },
            onEvent,
          });
        }),
    });
  });
}

/**
 * The thread gets its links to the sources of a run only when the run ends. A
 * citation names a part of a source, so the parts come first, in the order in
 * which the run numbers them.
 */
function readRunReferences(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "resolveContentEntityByAnyId"
  >,
  execution: AiExecution,
): Effect.Effect<ContentEntity[]> {
  return Effect.gen(function* () {
    const packets = execution.request.sourcePackets;
    const ids = [
      ...new Set([
        ...packets.map(({ id }) => id),
        ...packets.flatMap(
          (packet) =>
            getMemexSourcePacketMetadata(packet).rootContentEntityId ?? [],
        ),
      ]),
    ];
    const contentIds = ids.filter((id) => !ctx.resolveContentEntityByAnyId(id));
    const read = contentIds.length
      ? yield* viewerTaskEffect(
          ctx.fields.threadReads,
          Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.pageInteractions.getContentEntities(
                { contentIds, includeSelectors: true },
                { signal: ctx.fields.threadReads },
              ),
            catch: (error) => error,
          }),
        )
      : Option.none();
    const loaded = new Map(
      Option.getOrElse(read, (): ContentEntity[] => []).map((entity) => [
        entity.id,
        entity,
      ]),
    );
    return ids.flatMap(
      (id) => loaded.get(id) ?? ctx.resolveContentEntityByAnyId(id) ?? [],
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportChatError(ctx, error, {
          context: "AI chat could not read the sources of a running reply",
          errorClass: "yellow",
        });
        return [];
      }),
    ),
  );
}
