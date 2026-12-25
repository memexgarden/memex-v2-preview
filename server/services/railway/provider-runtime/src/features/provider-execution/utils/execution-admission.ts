import { Effect } from "effect";
import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiRuntimeConnection,
} from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import { SessionBusyError } from "../../core/utils/execution-state-errors";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { endAbandonedExecution } from "./abandoned-execution";
import {
  assertRestartRequestMatches,
  validateRestartCheckpoint,
} from "./conversation-restart";

interface AdmissionParams {
  userId: string;
  /** The caller's own copy: admission adds the conversation history to it. */
  request: AiExecutionRequest;
  connection: AiRuntimeConnection;
}

interface AdmissionControl {
  isStopping(): boolean;
  cancelActiveExecutions(userId: string, threadId: string): Effect.Effect<void>;
  acquireCapacity(): () => void;
}

/** An execution that is saved and holds its place in the capacity limits. */
interface AdmittedRun {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  /** The earlier run of the same session, which ended before this one. */
  previousRun?: Promise<void>;
  releaseCapacity: () => void;
}

/**
 * Replaces a chat from one of its messages. Returns only the execution when an
 * earlier request with the same ID already did this.
 */
export function admitConversationRestart(
  deps: AdmissionControl & {
    storage: Pick<
      AiRuntimeStorageInterface,
      | "listConversationTurns"
      | "resolveConversationRestart"
      | "restartConversation"
    >;
    stateHomes: Parameters<typeof validateRestartCheckpoint>[0]["stateHomes"];
  },
  params: AdmissionParams & {
    restart: NonNullable<AiExecutionRequest["conversationRestart"]>;
  },
): Effect.Effect<AdmittedRun | { existing: AiExecution }, unknown> {
  const { userId, request, connection, restart } = params;
  return Effect.gen(function* () {
    const threadId = request.metadata?.memexThreadId;
    if (
      typeof threadId !== "string" ||
      !threadId ||
      request.taskKind !== "chat" ||
      request.sessionBindingId ||
      request.metadata?.restartProviderSession === true
    ) {
      return yield* Effect.fail(
        new Error(
          "Conversation restart requires a chat thread and a message target",
        ),
      );
    }
    const target = yield* deps.storage.resolveConversationRestart({
      userId,
      connectionId: connection.id,
      threadId,
      messageId: restart.messageId,
      expectedRevision: restart.expectedRevision,
    });
    yield* validateRestartCheckpoint({
      target,
      connection,
      stateHomes: deps.stateHomes,
    });
    // Without a checkpoint of the earlier turns, as after a move to
    // another provider, the new session gets them as text.
    if (!target.checkpoint) {
      const conversationHistory = yield* deps.storage.listConversationTurns({
        userId,
        memexThreadId: threadId,
        beforeMessageId: restart.messageId,
      });
      if (conversationHistory.length) {
        request.conversationHistory = conversationHistory;
      }
    }
    yield* deps.cancelActiveExecutions(userId, threadId);
    if (deps.isStopping()) {
      return yield* Effect.fail(new Error("Provider runtime is shutting down"));
    }
    const releaseCapacity = yield* Effect.try({
      try: () => deps.acquireCapacity(),
      catch: (error) => error,
    });
    const restarted = yield* deps.storage.restartConversation({
      userId,
      connection,
      request,
      currentSessionId: target.currentSessionId,
    });
    if (!restarted.created) {
      yield* attempt(() =>
        assertRestartRequestMatches(restarted.execution, request),
      );
      releaseCapacity();
      return { existing: restarted.execution };
    }
    return {
      session: restarted.session,
      execution: restarted.execution,
      releaseCapacity,
    };
  });
}

/** Saves a new execution in the session that its request belongs to. */
export function admitExecution(
  deps: AdmissionControl & {
    storage: Pick<
      AiRuntimeStorageInterface,
      | "createExecution"
      | "getThreadSessionConnectionId"
      | "listConversationTurns"
      | "resolveSession"
    > &
      Parameters<typeof endAbandonedExecution>[0];
    getSessionRun(sessionId: string): Promise<void> | undefined;
  },
  params: AdmissionParams,
): Effect.Effect<AdmittedRun, unknown> {
  const { userId, request, connection } = params;
  return Effect.gen(function* () {
    const threadId = request.metadata?.memexThreadId;
    if (request.metadata?.restartProviderSession === true) {
      if (typeof threadId !== "string" || !threadId) {
        return yield* Effect.fail(
          new Error("Provider session restart requires a Memex thread ID"),
        );
      }
      yield* deps.cancelActiveExecutions(userId, threadId);
    } else if (
      typeof threadId === "string" &&
      threadId &&
      !request.sessionBindingId
    ) {
      // A chat that moves to another provider replaces its session
      // there, so the old provider's runs stop first.
      const threadConnectionId =
        yield* deps.storage.getThreadSessionConnectionId(userId, threadId);
      if (threadConnectionId && threadConnectionId !== connection.id) {
        yield* deps.cancelActiveExecutions(userId, threadId);
        yield* endAbandonedExecution(deps.storage, {
          userId,
          memexThreadId: threadId,
        });
      }
    }
    const releaseCapacity = yield* Effect.try({
      try: () => deps.acquireCapacity(),
      catch: (error) => error,
    });
    let session = yield* deps.storage.resolveSession({
      userId,
      connection,
      request,
    });
    const previousRun = deps.getSessionRun(session.id);
    if (previousRun) {
      // The native state and stable workspace must finish saving and
      // cleaning up before another execution reuses this binding.
      yield* attempt(() => previousRun);
      session = yield* deps.storage.resolveSession({
        userId,
        connection,
        request,
      });
    }
    if (deps.isStopping()) {
      return yield* Effect.fail(new Error("Provider runtime is shutting down"));
    }
    const createExecution = Effect.gen(function* () {
      // A new provider session has not seen the chat's earlier turns.
      if (
        request.taskKind === "chat" &&
        typeof threadId === "string" &&
        threadId &&
        !session.nativeSessionId &&
        request.metadata?.restartProviderSession !== true
      ) {
        const conversationHistory = yield* deps.storage.listConversationTurns({
          userId,
          memexThreadId: threadId,
        });
        if (conversationHistory.length) {
          request.conversationHistory = conversationHistory;
        }
      }
      return yield* deps.storage.createExecution({
        request: {
          ...request,
          sessionBindingId: session.id,
          metadata: {
            ...request.metadata,
            conversationRevision: session.conversationRevision ?? 0,
          },
        },
        connection,
        session,
      });
    });
    const execution = yield* createExecution.pipe(
      Effect.catchIf(
        (error) => error instanceof SessionBusyError,
        (busy) =>
          endAbandonedExecution(deps.storage, {
            userId,
            sessionId: session.id,
          }).pipe(
            Effect.flatMap((ended) =>
              ended ? createExecution : Effect.fail(busy),
            ),
          ),
      ),
    );
    return { execution, session, previousRun, releaseCapacity };
  });
}
