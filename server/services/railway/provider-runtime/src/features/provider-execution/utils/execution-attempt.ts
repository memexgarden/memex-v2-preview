import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import { untilAborted } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION } from "../../core/utils/common-runtime-values";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { addEarlierTurns } from "./earlier-turns";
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
import { keepSessionLease, SessionLeaseLostError } from "./session-lease";
import { startChatIndexing } from "./start-chat-indexing";
import { startWhenSessionIsFree } from "./stopped-execution";
import { ProviderExecutionSourceRegistry } from "./source-registry";

export interface ExecutionAttemptDeps extends ProviderLaunchDeps {
  storage: ProviderLaunchDeps["storage"] &
    Parameters<typeof saveExecutionCheckpoint>[0] &
    Parameters<typeof saveCompletedChat>[0] &
    Parameters<typeof releaseExecutionResources>[0] &
    Pick<AiRuntimeStorageInterface, "renewSessionLease" | "updateExecution"> &
    Parameters<typeof startWhenSessionIsFree>[0] &
    Parameters<typeof addEarlierTurns>[0];
  events: ExecutionEventSink;
  chatIndexing: ChatIndexingServiceInterface;
}

/** What the attempt shares with the owner of the running executions. */
export interface ExecutionAttemptControl {
  isCancellationPending(): boolean;
  /** Whether the runtime shuts down, so that no attempt may start. */
  isStopping(): boolean;
  /** Sends a pending Stop to the newly started process at most once. */
  dispatchPendingStop(active: ActiveExecution): void;
  /** Aborts the signal when the user disconnected the provider. */
  verifyConnection(): Effect.Effect<void, unknown>;
  /** Looks for a Stop that another replica saved. */
  findStop(): Effect.Effect<void, unknown>;
  onProviderStarted(active: ActiveExecution): void;
  onLeaseLost(error: SessionLeaseLostError): void;
  onAttemptEnded(params: { retrying: boolean }): void;
}

/**
 * Runs the provider once for an execution inside an Effect scope. Saves the
 * outcome and releases everything that the attempt holds via scope finalizers,
 * also when it fails. Fails only when a retry must follow or when finalization
 * fails.
 */
export function runExecutionAttempt(
  deps: ExecutionAttemptDeps,
  control: ExecutionAttemptControl,
  params: AttemptRetryOptions & {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    persistInitialChat: Effect.Effect<void, unknown>;
    signal: AbortSignal;
    /** Aborts at a Stop or a shutdown, before the provider starts. */
    stopSignal: AbortSignal;
  },
): Effect.Effect<void, unknown> {
  return Effect.scoped(
    Effect.gen(function* () {
      let { execution } = params;
      const { session, signal, persistInitialChat, authenticationRetry } =
        params;
      const latency = new ExecutionLatencyRecorder(execution);
      const resources = createExecutionResources();
      const turn = createProviderTurn(session.nativeSessionId);
      let events = new ExecutionEventWriter(deps.events, execution);
      let answer: ExecutionAnswerStream | undefined;
      let sources: ProviderExecutionSourceRegistry | undefined;
      let responseCompleted = false;
      let chatSaved = false;
      let retrying = false;
      let pendingLaunch: Promise<unknown> | undefined;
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

      // Registered in reverse execution order (LIFO): provider stop, final chat
      // persistence, then coordinator detach, then resource release.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          // Wait for an interrupted launch to settle before releasing resources
          // so late-acquired homes, workspaces, leases, or processes are disposed.
          if (pendingLaunch) {
            yield* Effect.promise(() => pendingLaunch!.catch(() => undefined));
          }
          yield* releaseExecutionResources(deps.storage, {
            executionId: execution.id,
            sessionId: session.id,
            resources,
          });
        }).pipe(Effect.orDie),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          control.onAttemptEnded({ retrying });
        }),
      );
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (!chatSaved && !retrying) {
            yield* persistInitialChat;
            yield* deps.storage.persistChatExecution({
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
        }).pipe(Effect.orDie),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => resources.process?.cancel()),
      );

      const attemptBody = Effect.gen(function* () {
        yield* Effect.try({
          try: () => {
            signal.throwIfAborted();
            assertNotCancelled();
            if (control.isStopping())
              throw new Error("Provider runtime is shutting down");
          },
          catch: (error) => error,
        });
        yield* persistInitialChat;
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
        const lease = {
          sessionId: session.id,
          executionId: execution.id,
          expectedGeneration: session.stateGeneration,
          leaseToken: resources.leaseToken,
        };
        const stop = combineSignals(signal, params.stopSignal);
        const stored = yield* startWhenSessionIsFree(deps.storage, {
          userId: execution.userId,
          connectionId: execution.connectionId,
          ...lease,
          signal: stop,
        });
        resources.sessionLeased = true;
        yield* Effect.forkScoped(
          keepSessionLease(deps.storage, {
            lease,
            isLeased: () => resources.sessionLeased,
            onLost: (error) => control.onLeaseLost(error),
          }),
        );
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
        execution = {
          ...execution,
          request: yield* untilAborted(
            stop,
            addEarlierTurns(deps.storage, { execution, session }),
          ),
          status: "running",
        };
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
        const { active, provider, startedAt, timeoutMs } =
          yield* Effect.tryPromise({
            try: (effectSignal) => {
              const launchPromise = runRuntimeEffect(
                launchProvider(deps, {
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
                        protocolVersion:
                          AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
                        contentEntityIds: effect.contentEntityIds,
                        contentProcessingRequestIds:
                          effect.contentProcessingRequestIds,
                      },
                    });
                    answerStream.replaceSources(registry.packets);
                  },
                  assertNotCancelled,
                  verifyConnection: () => control.verifyConnection(),
                  signal: combineSignals(signal, effectSignal),
                  stopSignal: params.stopSignal,
                }),
              );
              pendingLaunch = launchPromise;
              return launchPromise.finally(() => {
                if (pendingLaunch === launchPromise) {
                  pendingLaunch = undefined;
                }
              });
            },
            catch: (error) => error,
          });
        control.onProviderStarted(active);
        if (isCancellationPending()) {
          control.dispatchPendingStop(active);
        }

        const { terminalStatus, citationRepairRequested } =
          yield* readProviderOutput(active, {
            turn,
            answer: answerStream,
            events,
            latency,
            sources: registry,
            preparedSourceEffects,
            takeTransportFailure: () =>
              resources.mcpProxy?.takeTransportFailure(),
            storage: deps.storage,
            signal,
            isCancellationPending,
          });
        yield* assertProviderCompleted({
          process: active.process,
          terminalStatus,
          turn,
          latency,
          startedAt,
          timeoutMs,
          signal,
        });

        const finalAnswer = yield* Effect.try({
          try: () =>
            publishFinalAnswer({
              execution,
              answer: answerStream,
              events,
              sources: registry,
              repairRequested: citationRepairRequested,
            }),
          catch: (error) => error,
        });
        assistantText = finalAnswer.text;
        responseCompleted = true;

        const checkpoint = yield* saveExecutionCheckpoint(deps.storage, {
          execution,
          session,
          process: active.process,
          provider,
          resources,
          turn,
          events,
          latency,
          authenticationRetry,
          signal,
        });
        const result = yield* saveCompletedChat(deps.storage, {
          execution,
          session,
          finalAnswer,
          reasoningText: answerStream.reasoningText,
          checkpoint,
          nativeSessionId: turn.nativeSessionId,
          getStateChanges,
          latency,
        }).pipe(
          Effect.tap(() => {
            chatSaved = true;
            return Effect.void;
          }),
          Effect.uninterruptible,
        );
        startChatIndexing(deps.chatIndexing, execution, session);
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
        yield* events.append({ type: "completed", result });
        yield* Effect.tryPromise({
          try: () => events.flush(),
          catch: (error) => error,
        });
        yield* deps.storage.updateExecution({
          userId: execution.userId,
          executionId: execution.id,
          status: "completed",
          result,
        });
        latency.record("completed");
      });

      yield* attemptBody.pipe(
        // The database refuses the start and the approvals of a cancelled run,
        // so a saved Stop can be the reason of the failure.
        Effect.tapError(() => Effect.ignore(control.findStop())),
        Effect.catch((error) =>
          Effect.gen(function* () {
            const failure = yield* resolveAttemptFailure({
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
              return yield* Effect.fail(retryError);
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
              assistantText =
                failure.cancelled ||
                failure.error instanceof SessionLeaseLostError
                  ? (answer?.streamedText ?? "")
                  : "";
            }
            yield* reportAttemptFailure(deps.storage, {
              execution,
              failure,
              responseCompleted,
              sourceCount: sources?.packets.length ?? 0,
              events,
              subscriptionLease: resources.subscriptionLease,
            });
          }),
        ),
      );
    }),
  );
}
