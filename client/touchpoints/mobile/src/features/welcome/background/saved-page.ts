import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type {
    AnnotationEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { WelcomeCloudServiceInterface } from '../services/welcome-cloud-service'

export interface SavedPageContext {
    userId: string
    apiUrl: string
    functionsUrl: string
    publishableKey: string
    authSession: AuthSessionPayload
}

export interface SavedPageBackgroundRemoteInterface {
    loadSavedPage(
        context: SavedPageContext,
        processingRequestId: string,
    ): Promise<{
        contentId: string
        tagIds: string[]
    }>
    loadSavedPageTags(context: SavedPageContext): Promise<TagEntity[]>
    savePageTags(
        context: SavedPageContext,
        params: {
            contentId: string
            addedTagIds: string[]
            removedTagIds: string[]
        },
    ): Promise<void>
    savePageNote(
        context: SavedPageContext,
        params: {
            contentId: string
            note: string
            annotationId: string
            annotation: AnnotationEntity | null
        },
    ): Promise<AnnotationEntity>
}

export class SavedPageBackground {
    readonly remoteInterface: SavedPageBackgroundRemoteInterface = {
        loadSavedPage: this.loadSavedPage.bind(this),
        loadSavedPageTags: this.loadSavedPageTags.bind(this),
        savePageTags: this.savePageTags.bind(this),
        savePageNote: this.savePageNote.bind(this),
    }

    constructor(private readonly cloud: WelcomeCloudServiceInterface) {}

    private async storage(context: SavedPageContext) {
        const { createSavedPageStorage } =
            await import('~/setup/saved-page-storage')
        return createSavedPageStorage(context)
    }

    async loadSavedPage(
        context: SavedPageContext,
        processingRequestId: string,
    ) {
        const storage = await this.storage(context)
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            const request =
                await storage.processingRequests.getProcessingRequest(
                    processingRequestId,
                )
            if (request.fetch_status === 'failed') {
                throw new Error(
                    request.fetch_error || 'The link could not be saved.',
                )
            }
            if (
                request.content_entity_id &&
                request.fetch_status === 'completed'
            ) {
                const [entity] =
                    await storage.pageInteractions.getContentEntitiesByIds(
                        [request.content_entity_id],
                        { user_id: context.userId },
                    )
                if (!entity)
                    throw new Error('The saved link could not be loaded.')
                return {
                    contentId: request.content_entity_id,
                    tagIds: entity.tag_ids ?? [],
                }
            }
            await new Promise((resolve) => setTimeout(resolve, 750))
        }
        throw new Error('This link is still processing. Try again in a moment.')
    }

    async loadSavedPageTags(context: SavedPageContext) {
        const storage = await this.storage(context)
        return storage.pageInteractions.getAllTagsSortedByLastUsed(
            { recentlyUsedTagIds: [] },
            { user_id: context.userId },
        )
    }

    async savePageTags(
        context: SavedPageContext,
        params: {
            contentId: string
            addedTagIds: string[]
            removedTagIds: string[]
        },
    ) {
        const { pageInteractions } = await this.storage(context)
        const options = { user_id: context.userId }
        await Promise.all([
            ...params.addedTagIds.map((id) =>
                pageInteractions.addTagRelationship(
                    params.contentId,
                    id,
                    options,
                ),
            ),
            ...params.removedTagIds.map((id) =>
                pageInteractions.deleteTagRelationship(
                    params.contentId,
                    id,
                    options,
                ),
            ),
        ])
    }

    async savePageNote(
        context: SavedPageContext,
        params: {
            contentId: string
            note: string
            annotationId: string
            annotation: AnnotationEntity | null
        },
    ): Promise<AnnotationEntity> {
        const result = await this.cloud.savePageAnnotation(context, {
            data: {
                ...params.annotation,
                id: params.annotationId,
                type: 'annotation',
                text: params.note,
                content: {
                    type: 'doc',
                    content: params.note.split('\n').map((text) => ({
                        type: 'paragraph',
                        ...(text ? { content: [{ type: 'text', text }] } : {}),
                    })),
                },
            },
            relatedContentIds: [params.contentId],
        })
        if (!('entity' in result) || result.entity.type !== 'annotation') {
            throw new Error('The note could not be saved.')
        }
        return result.entity
    }
}
