import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type {
    SaveUserLibraryEntryInput,
    SaveUserLibraryEntryOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
export { SaveUserLibraryEntryLogic } from '../logic/save-user-library-entry-logic'

export async function saveUserLibraryEntry(
    input: SaveUserLibraryEntryInput,
    deps: FunctionHandlerDeps,
): Promise<SaveUserLibraryEntryOutput> {
    try {
        return await deps.pageInteractionsRuntimeWorkflow.saveUserLibraryEntry({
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
        })
    } catch (error: unknown) {
        if (!(error instanceof SaveInsufficientCreditsError)) {
            await captureBackendSentryException(error, {
                context: 'page-interactions:save-user-library-entry',
                extras: {
                    contentEntityId: input?.contentEntityId,
                    userId: deps.userId ?? undefined,
                },
            })
        }
        throw error
    }
}

export const saveUserLibraryEntryOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
