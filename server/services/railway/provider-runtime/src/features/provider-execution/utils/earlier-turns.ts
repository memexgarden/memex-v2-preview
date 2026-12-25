import { Effect } from "effect";
import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionSessionBinding,
} from "../../core/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";

/**
 * Gives a new provider session the turns of the chat that it has not seen. The
 * run must hold the session: the run before it saves a stopped answer until then.
 */
export function addEarlierTurns(
  storage: Pick<AiRuntimeStorageInterface, "listConversationTurns">,
  run: { execution: AiExecution; session: AiExecutionSessionBinding },
): Effect.Effect<AiExecutionRequest, unknown> {
  return Effect.gen(function* () {
    const { id, userId, request } = run.execution;
    const threadId = request.metadata?.memexThreadId;
    if (
      request.taskKind !== "chat" ||
      typeof threadId !== "string" ||
      !threadId ||
      run.session.nativeSessionId ||
      request.conversationRestart ||
      request.metadata?.restartProviderSession === true
    ) {
      return request;
    }
    const conversationHistory = yield* storage.listConversationTurns({
      userId,
      memexThreadId: threadId,
      // The message of this run is saved already, except by the agent runner.
      beforeMessageId:
        request.metadata?.persistenceOwner === "agent_runner"
          ? undefined
          : `${id}:user`,
    });
    return conversationHistory.length
      ? { ...request, conversationHistory }
      : request;
  });
}
