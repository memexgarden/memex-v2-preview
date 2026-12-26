import type {
  SaveChatThreadInput,
  SaveChatThreadOutput,
} from "@app/common/features/ai-chat/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { startChatThreadIndexing } from "../../core/live/chat-thread-indexing";
import { createSaveChatThreadLogic } from "../../core/live/create-chat-thread-saving";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  ChatThreadConflictError,
  InvalidChatThreadError,
} from "../utils/chat-thread-errors";

export async function saveChatThread(
  input: SaveChatThreadInput,
  deps: FunctionHandlerDeps,
): Promise<SaveChatThreadOutput> {
  try {
    return await runBoundaryEffect(
      createSaveChatThreadLogic(deps).execute({
        input,
        userId: deps.userId,
        startIndexing: (threadId) => startChatThreadIndexing(deps, threadId),
      }),
    );
  } catch (error: unknown) {
    if (
      !(error instanceof ChatThreadConflictError) &&
      !(error instanceof InvalidChatThreadError)
    ) {
      await captureBackendSentryException(error, {
        context: "ai-chat:save-chat-thread",
        extras: {
          threadId: input?.threadId,
          userId: deps.userId ?? undefined,
        },
      });
    }
    throw error;
  }
}

export const saveChatThreadOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
