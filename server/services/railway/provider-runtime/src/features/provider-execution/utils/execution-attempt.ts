import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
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
  /** Sends a pending Stop to the newly started process at most once. */
  dispatchPendingStop(active: ActiveExecution): void;
  /** Aborts the signal when the user disconnected the provider. */
  verifyConnection(): Promise<void>;
  onProviderStarted(active: ActiveExecution): void;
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
    persistInitialChat: () => Promise<void>;
    signal: AbortSignal;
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

      // Registered in reverse execution order (LIFO): final chat persistence,
      // then coordinator detach, then resource release.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          // Wait for an interrupted launch to settle before releasing resources
          // so late-acquired homes, workspaces, leases, or processes are disposed.
          if (pendingLaunch) {
            yield* Effect.promise(() => pendingLaunch!.catch(() => undefined));
          }
          yield* Effect.tryPromise({
            try: () =>
              releaseExecutionResources(deps.storage, {
                executionId: execution.id,
                sessionId: session.id,
                resources,
              }),
            catch: (error) => error,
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
            yield* Effect.tryPromise({
              try: () => persistInitialChat(),
              catch: (error) => error,
            });
            yield* Effect.tryPromise({
              try: () =>
                deps.storage.persistChatExecution({
                  execution: chatExecution,
                  session,
                  assistantText,
                  reasoningText: answer?.reasoningText ?? "",
                  result: undefined,
                  committedStateGeneration: session.stateGeneration,
                  nativeSessionId: turn.nativeSessionId,
                  persistencePhase: "final",
                  sourceEffects: getStateChanges(),
                }),
              catch: (error) => error,
            });
            startChatIndexing(deps.chatIndexing, execution, session);
          }
        }).pipe(Effect.orDie),
      );

      const attemptBody = Effect.gen(function* () {
        yield* Effect.try({
          try: () => {
            signal.throwIfAborted();
            assertNotCancelled();
          },
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => persistInitialChat(),
          catch: (error) => error,
        });
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
        const stored = yield* Effect.tryPromise({
          try: () =>
            deps.storage.startExecutionAttempt({
              userId: execution.userId,
              connectionId: execution.connectionId,
              sessionId: session.id,
              executionId: execution.id,
              expectedGeneration: session.stateGeneration,
              leaseToken: resources.leaseToken,
            }),
          catch: (error) => error,
        });
        resources.sessionLeased = true;
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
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
        const { active, provider, startedAt, timeoutMs } =
          yield* Effect.tryPromise({
            try: (effectSignal) => {
              const launchPromise = launchProvider(deps, {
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
              });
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
          yield* Effect.tryPromise({
            try: (effectSignal) =>
              readProviderOutput(active, {
                turn,
                answer: answerStream,
                events,
                latency,
                sources: registry,
                preparedSourceEffects,
                takeTransportFailure: () =>
                  resources.mcpProxy?.takeTransportFailure(),
                storage: deps.storage,
                signal: combineSignals(signal, effectSignal),
              }),
            catch: (error) => error,
          });
        yield* Effect.tryPromise({
          try: (effectSignal) =>
            assertProviderCompleted({
              process: active.process,
              terminalStatus,
              turn,
              latency,
              startedAt,
              timeoutMs,
              signal: combineSignals(signal, effectSignal),
            }),
          catch: (error) => error,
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

        const checkpoint = yield* Effect.tryPromise({
          try: (effectSignal) =>
            saveExecutionCheckpoint(deps.storage, {
              execution,
              session,
              process: active.process,
              provider,
              resources,
              turn,
              events,
              latency,
              authenticationRetry,
              signal: combineSignals(signal, effectSignal),
            }),
          catch: (error) => error,
        });
        const result = yield* Effect.tryPromise({
          try: () =>
            saveCompletedChat(deps.storage, {
              execution,
              session,
              finalAnswer,
              reasoningText: answerStream.reasoningText,
              checkpoint,
              nativeSessionId: turn.nativeSessionId,
              getStateChanges,
              persistInitialChat,
              latency,
            }),
          catch: (error) => error,
        });
        chatSaved = true;
        startChatIndexing(deps.chatIndexing, execution, session);
        yield* Effect.try({
          try: () => signal.throwIfAborted(),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => events.append({ type: "completed", result }),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => events.flush(),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () =>
            deps.storage.updateExecution({
              userId: execution.userId,
              executionId: execution.id,
              status: "completed",
              result,
            }),
          catch: (error) => error,
        });
        latency.record("completed");
      });

      yield* attemptBody.pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const failure = yield* Effect.tryPromise({
              try: () =>
                resolveAttemptFailure({
                  error,
                  resources,
                  turn,
                  latency,
                  isCancellationPending,
                  signal,
                }),
              catch: (reason) => reason,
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
              assistantText = failure.cancelled
                ? (answer?.streamedText ?? "")
                : "";
            }
            yield* Effect.tryPromise({
              try: () =>
                reportAttemptFailure(deps.storage, {
                  execution,
                  failure,
                  responseCompleted,
                  sourceCount: sources?.packets.length ?? 0,
                  events,
                  subscriptionLease: resources.subscriptionLease,
                }),
              catch: (reason) => reason,
            });
          }),
        ),
      );
    }),
  );
}
