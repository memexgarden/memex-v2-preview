import type {
    SetAnnotationPrivateInput,
    SetAnnotationPrivateOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import type { BackendStorageModules } from '~/storage/types'

export class SetAnnotationPrivateLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'pageInteractions'>
        },
    ) {}

    async execute(params: {
        input: SetAnnotationPrivateInput
        userId: string | null
        syncSearchContentUserIds: (contentId: string) => Promise<void>
    }): Promise<SetAnnotationPrivateOutput> {
        const { input, userId } = params
        if (!userId) {
            throw new Error('Authentication required')
        }

        const annotationId =
            typeof input?.annotationId === 'string'
                ? input.annotationId.trim()
                : ''
        if (!annotationId || typeof input?.isPrivate !== 'boolean') {
            throw new Error('annotationId and isPrivate are required')
        }

        const storage = this.deps.storage.pageInteractions
        const libraryRow = await storage.lookupUserLibraryRowByAnyId({
            userId,
            idOrContentId: annotationId,
        })
        const resolvedAnnotationId =
            libraryRow?.content_id ??
            (isUuidString(annotationId) ? annotationId : undefined)
        if (!resolvedAnnotationId) {
            throw new Error(
                `Annotation not found or not writable: ${annotationId}`,
            )
        }

        const entity = await storage.getStoredContentEntity({
            contentEntityId: resolvedAnnotationId,
        })
        if (
            !entity ||
            entity.type !== 'annotation' ||
            entity.user_id !== userId
        ) {
            throw new Error(
                `Annotation not found or not writable: ${annotationId}`,
            )
        }

        await storage.setAnnotationPrivate({
            annotationId: resolvedAnnotationId,
            isPrivate: input.isPrivate,
        })
        await params.syncSearchContentUserIds(resolvedAnnotationId)

        return { success: true }
    }
}
