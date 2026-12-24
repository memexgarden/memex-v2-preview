import type {
  PatchContentEntityMetadataInput,
  PatchContentEntityMetadataOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { startChatThreadIndexing } from "../../core/live/chat-thread-indexing";

export async function patchContentEntityMetadata(
  input: PatchContentEntityMetadataInput,
  deps: FunctionHandlerDeps,
): Promise<PatchContentEntityMetadataOutput> {
  const result =
    await deps.pageInteractionsRuntimeWorkflow.patchContentEntityMetadata({
      input,
      userId: deps.userId,
      syncSearchContentUserIds: (contentId) =>
        deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
          deps,
          contentId,
        }),
    });
  // Search shows the title of a chat. Other content types are left alone.
  if ("title" in input.patch) {
    startChatThreadIndexing(deps, input.contentEntityId);
  }
  return result;
}

export const patchContentEntityMetadataOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
