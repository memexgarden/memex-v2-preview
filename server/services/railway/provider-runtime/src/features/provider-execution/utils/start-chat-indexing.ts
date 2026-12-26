import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import type { ChatIndexingServiceInterface } from "../services/types";

/** Call after a save of the chat. An execution without a chat has no thread. */
export function startChatIndexing(
  chatIndexing: ChatIndexingServiceInterface,
  execution: AiExecution,
  session: AiExecutionSessionBinding,
): void {
  if (!session.memexThreadId) return;
  chatIndexing.start({
    userId: execution.userId,
    threadId: session.memexThreadId,
  });
}
