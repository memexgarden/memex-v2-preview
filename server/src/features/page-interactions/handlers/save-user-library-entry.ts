import { Cause, Effect } from "effect";
import { canSaveSharedItem } from "../utils/can-save-shared-item";
import { ContentEntityNotSavableError } from "../utils/content-entity-not-savable-error";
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

export function saveUserLibraryEntry(
  input: SaveUserLibraryEntryInput & {
    sharedResourceId?: string;
    publicToken?: string;
  },
  deps: FunctionHandlerDeps,
): Promise<SaveUserLibraryEntryOutput> {
  return runBoundaryEffect(
    deps.pageInteractionsRuntimeWorkflow
      .saveUserLibraryEntry({
        input,
        userId: deps.userId,
        isOpenThroughShare: (userId, contentId) =>
          canSaveSharedItem({ deps, userId, contentId, input }),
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
      })
      .pipe(
        Effect.tapCause((cause) => {
          const error = Cause.squash(cause);
          if (
            error instanceof SaveInsufficientCreditsError ||
            error instanceof ContentEntityNotSavableError
          ) {
            return Effect.void;
          }
          return Effect.promise(() =>
            captureBackendSentryException(error, {
              context: "page-interactions:save-user-library-entry",
              extras: {
                contentEntityId: input?.contentEntityId,
                userId: deps.userId ?? undefined,
              },
            }),
          );
        }),
      ),
  );
}

export const saveUserLibraryEntryOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
