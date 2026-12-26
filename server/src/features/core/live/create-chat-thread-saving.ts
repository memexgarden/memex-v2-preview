import { SaveChatThreadLogic } from "~/features/ai-chat/logic/save-chat-thread-logic";
import type { FunctionHandlerDeps } from "../handlers/types";

export function createSaveChatThreadLogic(
  deps: Pick<FunctionHandlerDeps, "storage">,
): SaveChatThreadLogic {
  return new SaveChatThreadLogic({ storage: { aiChat: deps.storage.aiChat } });
}
