import { isDeepStrictEqual } from "node:util";
import { Effect } from "effect";
import type {
  AiExecution,
  AiExecutionRequest,
  AiRuntimeConnection,
} from "../../core/types";
import type { ConversationRestartTarget } from "../../provider-state/types";

interface NativeStateHomes {
  acquire(params: {
    sessionId: string;
    checkpoint: { objectPath: string; generation: number; checksum?: string };
  }): Effect.Effect<{ dispose: Effect.Effect<void, unknown> }, unknown>;
}

/** A repeated restart must ask for the same execution as the first one. */
export function assertRestartRequestMatches(
  execution: AiExecution,
  request: AiExecutionRequest,
): void {
  if (
    execution.connectionId !== request.connectionId ||
    execution.taskKind !== request.taskKind ||
    execution.request.metadata?.memexThreadId !==
      request.metadata?.memexThreadId ||
    !isDeepStrictEqual(execution.request.input, request.input) ||
    !isDeepStrictEqual(
      execution.request.conversationRestart,
      request.conversationRestart,
    )
  ) {
    throw new Error("Execution ID was already used for a different request");
  }
}

/** Refuses a checkpoint that the provider cannot continue from. */
export function validateRestartCheckpoint(params: {
  target: ConversationRestartTarget;
  connection: AiRuntimeConnection;
  stateHomes: NativeStateHomes;
}): Effect.Effect<void, unknown> {
  const { target, connection } = params;
  const checkpoint = target.checkpoint;
  if (!checkpoint) return Effect.void;
  if (
    !connection.capabilities.supportsSessionResume ||
    checkpoint.capabilities.provider !== connection.provider ||
    checkpoint.capabilities.sessionStateMode !==
      connection.capabilities.sessionStateMode ||
    checkpoint.runtimeVersion !== connection.capabilities.runtimeVersion ||
    checkpoint.adapterVersion !== connection.capabilities.adapterVersion
  ) {
    return Effect.fail(
      new Error("The provider cannot restore this conversation checkpoint"),
    );
  }
  if (
    checkpoint.capabilities.sessionStateMode === "encrypted_bundle" &&
    !checkpoint.stateBundleId
  ) {
    return Effect.fail(
      new Error("The conversation checkpoint has no native state bundle"),
    );
  }
  if (!checkpoint.stateBundleId) return Effect.void;
  return Effect.acquireUseRelease(
    params.stateHomes.acquire({
      sessionId: target.currentSessionId ?? checkpoint.executionId,
      checkpoint: {
        objectPath: checkpoint.stateBundleId,
        generation: checkpoint.stateGeneration,
        checksum: checkpoint.stateBundleChecksum,
      },
    }),
    () => Effect.void,
    (home) => home.dispose,
  );
}
