import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type {
  SaveUserLibraryEntryInput,
  SaveUserLibraryEntryOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";

export async function saveUserLibraryEntry(
  input: SaveUserLibraryEntryInput,
  deps: FunctionHandlerDeps,
): Promise<SaveUserLibraryEntryOutput> {
  try {
    return await runBoundaryEffect(
      deps.pageInteractionsRuntimeWorkflow.saveUserLibraryEntry({
        input,
        userId: deps.userId,
        syncSocialTargets: (postId, libraryId, tweet) =>
          deps.socialSaveWorkflow.syncSavedSocialPostTargets({
            deps,
            postId,
            libraryId,
            tweet,
          }),
        syncSearchContentUserIds: (contentId) =>
          deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
            deps,
            contentId,
          }),
      }),
    );
  } catch (error: unknown) {
    if (!(error instanceof SaveInsufficientCreditsError)) {
      await captureBackendSentryException(error, {
        context: "page-interactions:save-user-library-entry",
        extras: {
          contentEntityId: input?.contentEntityId,
          userId: deps.userId ?? undefined,
        },
      });
    }
    throw error;
  }
}

export const saveUserLibraryEntryOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
