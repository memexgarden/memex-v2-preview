import type {
  IndexChatThreadInput,
  IndexChatThreadOutput,
} from "@app/common/features/ai-chat/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { startChatThreadIndexing } from "../../core/live/chat-thread-indexing";
import { InvalidChatThreadError } from "../utils/chat-thread-errors";

/** Lets the provider runtime index a chat that it saved itself. */
export async function indexChatThread(
  input: IndexChatThreadInput,
  deps: FunctionHandlerDeps,
): Promise<IndexChatThreadOutput> {
  if (!isUuidString(input?.threadId)) {
    throw new InvalidChatThreadError("threadId must be a valid UUID");
  }
  startChatThreadIndexing(deps, input.threadId);
  return { accepted: true };
}

export const indexChatThreadOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  oauthExposure: false,
  serviceAuth: {
    envVar: "PROVIDER_RUNTIME_INTERNAL_TOKEN",
    headerName: "x-provider-runtime-token",
    userIdHeader: "x-memex-user-id",
  },
};
