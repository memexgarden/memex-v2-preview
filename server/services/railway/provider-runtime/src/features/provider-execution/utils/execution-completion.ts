import type {
  AiExecution,
  AiExecutionResult,
  AiExecutionSessionBinding,
  AiExecutionStateChanges,
} from "../../core/types";
import type {
  CommitCheckpointParams,
  PersistChatExecutionParams,
  UpdateExecutionParams,
} from "../../provider-state/types";
import type { ExecutionAnswerStream } from "./execution-answer-stream";
import { validateFinalAnswer } from "./execution-citations";
import type { ExecutionEventWriter } from "./execution-event-writer";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import type {
  ExecutionResources,
  PreparedProvider,
} from "./execution-resources";
import type { RuntimeProcessHandle } from "./process-executor";
import type { ProviderTurn } from "./provider-events";
import type { ProviderExecutionSourceRegistry } from "./source-registry";

type FinalAnswer = ReturnType<typeof validateFinalAnswer>;
type Checkpoint = Awaited<
  ReturnType<PreparedProvider["nativeHome"]["capture"]>
>;

/** Checks the answer of a completed turn, and sends it to clients. */
export function publishFinalAnswer(params: {
  execution: AiExecution;
  answer: ExecutionAnswerStream;
  events: Pick<ExecutionEventWriter, "appendLive">;
  sources: ProviderExecutionSourceRegistry;
  repairRequested: boolean;
}): FinalAnswer {
  const { answer, events } = params;
  const finalAnswer = validateFinalAnswer({
    execution: params.execution,
    rawText: answer.rawText,
    sources: params.sources.packets,
    repairRequested: params.repairRequested,
  });
  for (const citation of finalAnswer.citations) {
    events.appendLive({ type: "citation", citation });
  }
  if (!answer.hasStreamedText) {
    events.appendLive({
      type: "message_delta",
      messageId: answer.messageId,
      text: finalAnswer.text,
    });
  }
  // This ends the user's response. Durable execution completion still
  // waits for storage so other consumers can rely on the checkpoint.
  events.appendLive({
    type: "message_completed",
    messageId: answer.messageId,
    text: finalAnswer.text,
  });
  return finalAnswer;
}

/** Saves the native state of the provider, and gives the session back. */
export async function saveExecutionCheckpoint(
  storage: {
    updateExecution(params: UpdateExecutionParams): Promise<unknown>;
    commitCheckpoint(params: CommitCheckpointParams): Promise<unknown>;
  },
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    process: RuntimeProcessHandle;
    provider: PreparedProvider;
    resources: Pick<
      ExecutionResources,
      "leaseToken" | "sessionLeased" | "subscriptionLease"
    >;
    turn: Pick<ProviderTurn, "nativeSessionId">;
    events: Pick<ExecutionEventWriter, "append" | "flush" | "lastSequence">;
    latency: Pick<ExecutionLatencyRecorder, "record">;
    authenticationRetry: boolean;
    markSessionReady: () => void;
    signal: AbortSignal;
  },
): Promise<Checkpoint> {
  const { execution, session, provider, resources, events, signal } = params;
  await params.process.wait();
  const flushStartedAt = performance.now();
  await events.flush();
  params.latency.record(
    "event_queue_drained",
    performance.now() - flushStartedAt,
  );

  const checkpointStartedAt = performance.now();
  signal.throwIfAborted();
  await storage.updateExecution({
    userId: execution.userId,
    executionId: execution.id,
    status: "checkpointing",
  });
  await resources.subscriptionLease?.flush();
  if (params.authenticationRetry)
    await resources.subscriptionLease?.confirmValidation();
  const { nativeSessionId } = params.turn;
  if (session.capabilities.supportsSessionResume && !nativeSessionId) {
    throw new Error("Provider checkpoint is missing its native session ID");
  }
  const checkpoint = await provider.nativeHome.capture(
    session.stateGeneration + 1,
    provider.subscriptionAuthProvider === "codex"
      ? ["auth.json", "credential-recovery.json"]
      : provider.subscriptionAuthProvider === "claude"
        ? [".credentials.json", "credential-recovery.json"]
        : provider.subscriptionAuthProvider === "muse"
          ? [".config/muse/auth.json", "credential-recovery.json"]
          : undefined,
    provider.workspace.path,
  );
  signal.throwIfAborted();
  await storage.commitCheckpoint({
    sessionId: session.id,
    executionId: execution.id,
    expectedGeneration: session.stateGeneration,
    leaseToken: resources.leaseToken,
    nativeSessionId,
    stateBundlePath: checkpoint.objectPath,
    stateBundleChecksum: checkpoint.checksum,
    lastSequence: events.lastSequence,
  });
  resources.sessionLeased = false;
  params.markSessionReady();
  await events.append({
    type: "checkpoint_created",
    stateGeneration: checkpoint.generation,
    stateBundleId: checkpoint.objectPath,
    nativeSessionId,
  });
  params.latency.record(
    "checkpoint_saved",
    performance.now() - checkpointStartedAt,
  );
  return checkpoint;
}

/** Saves the answer in the chat, and returns the result of the execution. */
export async function saveCompletedChat(
  storage: {
    persistChatExecution(params: PersistChatExecutionParams): Promise<void>;
  },
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    finalAnswer: FinalAnswer;
    reasoningText: string;
    checkpoint: Checkpoint;
    nativeSessionId: string | undefined;
    getStateChanges: () => AiExecutionStateChanges;
    persistInitialChat: () => Promise<void>;
    latency: Pick<ExecutionLatencyRecorder, "record">;
  },
): Promise<AiExecutionResult> {
  const { execution, finalAnswer, checkpoint, nativeSessionId } = params;
  const result: AiExecutionResult = {
    version: 1,
    executionId: execution.id,
    status: "completed",
    output: finalAnswer.output,
    citations: finalAnswer.citations,
    artifacts: [],
    stateChanges: params.getStateChanges(),
    nativeSessionId,
    committedStateGeneration: checkpoint.generation,
  };
  const startedAt = performance.now();
  await params.persistInitialChat();
  await storage.persistChatExecution({
    execution,
    session: params.session,
    assistantText: finalAnswer.text,
    reasoningText: params.reasoningText,
    result,
    committedStateGeneration: checkpoint.generation,
    nativeSessionId,
    persistencePhase: "final",
    sourceEffects: params.getStateChanges(),
  });
  params.latency.record("rewrite_saved", performance.now() - startedAt);
  return result;
}
