import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import { AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION } from "../../core/utils/common-runtime-values";
import type {
  AiRuntimeEncryptedConnectionCredential,
  StartExecutionAttemptParams,
} from "../../provider-state/types";
import { ExecutionAnswerStream } from "./execution-answer-stream";
import {
  publishFinalAnswer,
  saveCompletedChat,
  saveExecutionCheckpoint,
} from "./execution-completion";
import {
  getPreparedSourceEffects,
  mergeExecutionStateChanges,
} from "./execution-coordinator-helpers";
import {
  ExecutionEventWriter,
  type ExecutionEventSink,
} from "./execution-event-writer";
import {
  getRetryError,
  reportAttemptFailure,
  resolveAttemptFailure,
} from "./execution-failure-report";
import { ExecutionLatencyRecorder } from "./execution-latency";
import {
  createExecutionResources,
  releaseExecutionResources,
} from "./execution-resources";
import type { AttemptRetryOptions } from "./execution-retries";
import { createProviderTurn } from "./provider-events";
import { launchProvider, type ProviderLaunchDeps } from "./provider-launch";
import {
  assertProviderCompleted,
  readProviderOutput,
  type ActiveExecution,
} from "./provider-output";
import type { ChatIndexingServiceInterface } from "../services/types";
import { startChatIndexing } from "./start-chat-indexing";
import { ProviderExecutionSourceRegistry } from "./source-registry";

export interface ExecutionAttemptDeps extends ProviderLaunchDeps {
  storage: ProviderLaunchDeps["storage"] &
    Parameters<typeof saveExecutionCheckpoint>[0] &
    Parameters<typeof saveCompletedChat>[0] &
    Parameters<typeof releaseExecutionResources>[0] & {
      startExecutionAttempt(
        params: StartExecutionAttemptParams,
      ): Promise<AiRuntimeEncryptedConnectionCredential>;
    };
  events: ExecutionEventSink;
  chatIndexing: ChatIndexingServiceInterface;
}

/** What the attempt shares with the owner of the running executions. */
export interface ExecutionAttemptControl {
  isCancellationPending(): boolean;
  /** Aborts the signal when the user disconnected the provider. */
  verifyConnection(): Promise<void>;
  onProviderStarted(active: ActiveExecution): void;
  onAttemptEnded(params: { retrying: boolean }): void;
}

/**
 * Runs the provider once for an execution. Saves the outcome and releases
 * everything that the attempt holds, also when it fails. Throws only when a
 * retry must follow or when the failure itself could not be saved.
 */
export async function runExecutionAttempt(
  deps: ExecutionAttemptDeps,
  control: ExecutionAttemptControl,
  params: AttemptRetryOptions & {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    persistInitialChat: () => Promise<void>;
    markSessionReady: () => void;
    signal: AbortSignal;
  },
): Promise<void> {
  let { execution } = params;
  const { session, signal, persistInitialChat, authenticationRetry } = params;
  const latency = new ExecutionLatencyRecorder(execution);
  const resources = createExecutionResources();
  const turn = createProviderTurn(session.nativeSessionId);
  let events = new ExecutionEventWriter(deps.events, execution);
  let answer: ExecutionAnswerStream | undefined;
  let sources: ProviderExecutionSourceRegistry | undefined;
  let responseCompleted = false;
  let chatSaved = false;
  let retrying = false;
  // What the chat gets when the attempt fails.
  let chatExecution = execution;
  let assistantText = "";
  const preparedSourceEffects = getPreparedSourceEffects(execution);
  const getStateChanges = () =>
    mergeExecutionStateChanges(
      preparedSourceEffects,
      sources?.getCumulativeStateChanges() ?? {},
    );
  const isCancellationPending = () => control.isCancellationPending();
  const assertNotCancelled = () => {
    if (isCancellationPending()) throw new Error("Execution cancelled");
  };
  try {
    signal.throwIfAborted();
    assertNotCancelled();
    await persistInitialChat();
    signal.throwIfAborted();
    const stored = await deps.storage.startExecutionAttempt({
      userId: execution.userId,
      connectionId: execution.connectionId,
      sessionId: session.id,
      executionId: execution.id,
      expectedGeneration: session.stateGeneration,
      leaseToken: resources.leaseToken,
    });
    resources.sessionLeased = true;
    signal.throwIfAborted();
    execution = { ...execution, status: "running" };
    const runningEvents = new ExecutionEventWriter(deps.events, execution);
    events = runningEvents;
    events.appendLive({ type: "status", status: "running" });

    const registry = new ProviderExecutionSourceRegistry(
      execution.request.sourcePackets,
    );
    sources = registry;
    const answerStream = new ExecutionAnswerStream(events, {
      messageId: `${execution.id}:assistant`,
      sources: registry.packets,
    });
    answer = answerStream;
    const { active, provider, startedAt, timeoutMs } = await launchProvider(
      deps,
      {
        execution,
        session,
        stored,
        sources: registry,
        authenticationRetry,
        resources,
        latency,
        onSourceEffect: async (effect) => {
          runningEvents.appendLive({
            type: "source_effect",
            effect: {
              protocolVersion: AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
              contentEntityIds: effect.contentEntityIds,
              contentProcessingRequestIds: effect.contentProcessingRequestIds,
            },
          });
          answerStream.replaceSources(registry.packets);
        },
        assertNotCancelled,
        verifyConnection: () => control.verifyConnection(),
        signal,
      },
    );
    control.onProviderStarted(active);
    if (isCancellationPending()) {
      const command = active.protocol.encodeCancel(execution);
      if (command) active.process.write(command);
      active.process.cancel();
    }

    const { terminalStatus, citationRepairRequested } =
      await readProviderOutput(active, {
        turn,
        answer,
        events,
        latency,
        sources,
        preparedSourceEffects,
        takeTransportFailure: () => resources.mcpProxy?.takeTransportFailure(),
        storage: deps.storage,
        signal,
      });
    await assertProviderCompleted({
      process: active.process,
      terminalStatus,
      turn,
      latency,
      startedAt,
      timeoutMs,
      signal,
    });

    const finalAnswer = publishFinalAnswer({
      execution,
      answer,
      events,
      sources,
      repairRequested: citationRepairRequested,
    });
    assistantText = finalAnswer.text;
    responseCompleted = true;

    const checkpoint = await saveExecutionCheckpoint(deps.storage, {
      execution,
      session,
      process: active.process,
      provider,
      resources,
      turn,
      events,
      latency,
      authenticationRetry,
      markSessionReady: params.markSessionReady,
      signal,
    });
    const result = await saveCompletedChat(deps.storage, {
      execution,
      session,
      finalAnswer,
      reasoningText: answer.reasoningText,
      checkpoint,
      nativeSessionId: turn.nativeSessionId,
      getStateChanges,
      persistInitialChat,
      latency,
    });
    chatSaved = true;
    startChatIndexing(deps.chatIndexing, execution, session);
    signal.throwIfAborted();
    await events.append({ type: "completed", result });
    await events.flush();
    await deps.storage.updateExecution({
      userId: execution.userId,
      executionId: execution.id,
      status: "completed",
      result,
    });
    latency.record("completed");
  } catch (error) {
    const failure = await resolveAttemptFailure({
      error,
      resources,
      turn,
      latency,
      isCancellationPending,
      signal,
    });
    const retryError = getRetryError(failure, {
      retryRateLimit: params.retryRateLimit,
      retryAuthentication: params.retryAuthentication,
      responseCompleted,
      isCancellationPending,
      signal,
    });
    if (retryError) {
      // Dispose the failed process/home before the next attempt reloads the
      // same connection. Do not emit a terminal event or disable it yet.
      retrying = true;
      throw retryError;
    }
    chatExecution = {
      ...execution,
      status: failure.status,
      error: failure.executionError,
      updatedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
    if (!responseCompleted) {
      // A stopped run keeps the answer text that already streamed.
      assistantText = failure.cancelled ? (answer?.streamedText ?? "") : "";
    }
    await reportAttemptFailure(deps.storage, {
      execution,
      failure,
      responseCompleted,
      sourceCount: sources?.packets.length ?? 0,
      events,
      subscriptionLease: resources.subscriptionLease,
    });
  } finally {
    try {
      if (!chatSaved && !retrying) {
        await persistInitialChat();
        await deps.storage.persistChatExecution({
          execution: chatExecution,
          session,
          assistantText,
          reasoningText: answer?.reasoningText ?? "",
          result: undefined,
          committedStateGeneration: session.stateGeneration,
          nativeSessionId: turn.nativeSessionId,
          persistencePhase: "final",
          sourceEffects: getStateChanges(),
        });
        startChatIndexing(deps.chatIndexing, execution, session);
      }
    } finally {
      control.onAttemptEnded({ retrying });
      await releaseExecutionResources(deps.storage, {
        executionId: execution.id,
        sessionId: session.id,
        resources,
      });
    }
  }
}
