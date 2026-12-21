import type { SaveContentItemInput } from '@app/common/features/page-interactions/cloud-functions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { getPublicSharedGrantReferenceIdsForSaveRequest } from '../utils/get-public-shared-grant-reference-ids-for-save-request'

export class SaveContentSharingLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'sharing'>
        },
    ) {}

    async ensurePublicSharedGrantForSaveRequest(params: {
        payload: SaveContentItemInput
        userId: string | null
        ensureGrantForToken: (publicToken: string) => Promise<void>
    }): Promise<void> {
        const { payload, userId, ensureGrantForToken } = params
        const sharedResourceId = payload.sharedResourceId?.trim()
        if (sharedResourceId) {
            if (!userId) {
                throw new Error('Authentication required')
            }

            const relatedContentIds =
                getPublicSharedGrantReferenceIdsForSaveRequest(payload)
            if (relatedContentIds.length === 0) {
                throw new Error('Shared note saves require related content')
            }

            const sharedResource =
                await this.deps.storage.sharing.getSharedResourceById(
                    sharedResourceId,
                )
            const matchesSharedLibraryEntry =
                sharedResource?.resource_type === 'library_entry' &&
                typeof sharedResource.resource_id === 'string' &&
                relatedContentIds.includes(sharedResource.resource_id)
            if (
                matchesSharedLibraryEntry &&
                (sharedResource.owner_user_id === userId ||
                    sharedResource.access_mode === 'public_link_contribute')
            ) {
                return
            }

            const matchingGrant = await Promise.all(
                relatedContentIds.map((contentId) =>
                    this.deps.storage.sharing.getActiveGrantForLibraryEntryResource(
                        {
                            sharedResourceId,
                            granteeUserId: userId,
                            contentId,
                            roles: ['writer'],
                        },
                    ),
                ),
            )

            if (matchingGrant.some((grant) => grant != null)) {
                return
            }

            throw new Error(
                'Write access is required for this shared note source',
            )
        }

        const publicToken = payload.publicToken?.trim()
        if (!publicToken) {
            return
        }

        await ensureGrantForToken(publicToken)
    }
}
