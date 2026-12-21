import type {
    DeleteContentEntityInput,
    DeleteContentEntityOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import type {
    FunctionHandlerDeps,
    PageInteractionsRuntimeWorkflow,
} from '~/functions/types'

const EMPTY_DELETE_RESULT: DeleteContentEntityOutput = {
    deletedAnnotationContentIds: [],
    deletedSelectorContentIds: [],
    deletedPageContentIds: [],
}

type DeleteContentEntityDeps = {
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'pageInteractions' | 'searchQdrant' | 'search'
    >
    pageInteractionsRuntimeWorkflow: Pick<
        PageInteractionsRuntimeWorkflow,
        'deleteSearchContentPoints' | 'syncSearchContentUserIds'
    >
}

export class DeleteContentEntityLogic {
    constructor(private readonly deps: DeleteContentEntityDeps) {}

    async execute({
        input,
        userId,
    }: {
        input: DeleteContentEntityInput
        userId: string | null
    }): Promise<DeleteContentEntityOutput> {
        if (!userId) {
            throw new Error('Authentication required')
        }

        if (!input || typeof input !== 'object') {
            throw new Error('Invalid delete content entity payload')
        }

        switch (input.kind) {
            case 'page':
                return this.deletePage(input.pageId, userId)
            case 'annotation':
                return this.deleteAnnotation(input.annotationId, userId)
            case 'selector':
                return this.deleteSelector(input.selectorId, userId)
            case 'chatThread':
                return this.deleteChatThread(input.threadId, userId)
            default:
                throw new Error('Unsupported delete content entity kind')
        }
    }

    private async deletePage(
        rawPageId: string,
        userId: string,
    ): Promise<DeleteContentEntityOutput> {
        const pageId = typeof rawPageId === 'string' ? rawPageId.trim() : ''
        if (!pageId) {
            throw new Error('pageId is required')
        }

        const result =
            await this.deps.storage.pageInteractions.deletePageForUser(pageId, {
                user_id: userId,
            })

        const deletedEntityIds = new Set([
            ...result.deletedAnnotationContentIds,
            ...result.deletedSelectorContentIds,
            ...result.deletedPageContentIds,
        ])

        await Promise.all([
            ...[...deletedEntityIds].map((contentId) =>
                this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
                    {
                        deps: this.deps,
                        contentId,
                    },
                ),
            ),
            ...(result.pageContentId &&
            !deletedEntityIds.has(result.pageContentId)
                ? [
                      this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                          {
                              deps: this.deps,
                              contentId: result.pageContentId,
                          },
                      ),
                  ]
                : []),
        ])

        return result
    }

    private async deleteAnnotation(
        rawAnnotationId: string,
        userId: string,
    ): Promise<DeleteContentEntityOutput> {
        const annotationId =
            typeof rawAnnotationId === 'string' ? rawAnnotationId.trim() : ''
        if (!annotationId) {
            throw new Error('annotationId is required')
        }

        const storage = this.deps.storage.pageInteractions
        const libraryRow = await storage.lookupUserLibraryRowByAnyId({
            userId,
            idOrContentId: annotationId,
        })
        const candidateId =
            libraryRow?.content_id ??
            (isUuidString(annotationId) ? annotationId : undefined)
        if (!candidateId) {
            return EMPTY_DELETE_RESULT
        }

        const entity = await storage.getStoredContentEntity({
            contentEntityId: candidateId,
        })

        if (!entity) {
            if (libraryRow) {
                await storage.deleteUserLibraryLinksForContentIds({
                    userId,
                    contentIds: [candidateId],
                })
                await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                    {
                        deps: this.deps,
                        contentId: candidateId,
                    },
                )
            }
            return EMPTY_DELETE_RESULT
        }

        if (entity.type === 'annotation' && entity.user_id === userId) {
            const referencedSelectorIds =
                await storage.getUserOwnedSelectorIdsReferencedByAnnotation({
                    annotationContentId: entity.id,
                    userId,
                })

            await storage.deleteAnnotationByContentId(entity.id, {
                user_id: userId,
            })

            const remainingSelectorIds =
                referencedSelectorIds.length > 0
                    ? new Set(
                          (
                              await storage.listContentEntityLookupRows(
                                  referencedSelectorIds,
                              )
                          ).map((row) => row.id),
                      )
                    : new Set<string>()
            const deletedSelectorContentIds = referencedSelectorIds.filter(
                (selectorId) => !remainingSelectorIds.has(selectorId),
            )

            await Promise.all([
                this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
                    {
                        deps: this.deps,
                        contentId: entity.id,
                    },
                ),
                ...deletedSelectorContentIds.map((contentId) =>
                    this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
                        {
                            deps: this.deps,
                            contentId,
                        },
                    ),
                ),
            ])

            return {
                deletedAnnotationContentIds: [entity.id],
                deletedSelectorContentIds,
                deletedPageContentIds: [],
            }
        }

        if (libraryRow) {
            await storage.deleteUserLibraryLinksForContentIds({
                userId,
                contentIds: [entity.id],
            })
            await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                {
                    deps: this.deps,
                    contentId: entity.id,
                },
            )
        }

        return EMPTY_DELETE_RESULT
    }

    private async deleteSelector(
        rawSelectorId: string,
        userId: string,
    ): Promise<DeleteContentEntityOutput> {
        const selectorId =
            typeof rawSelectorId === 'string' ? rawSelectorId.trim() : ''
        if (!selectorId) {
            throw new Error('selectorId is required')
        }

        const storage = this.deps.storage.pageInteractions
        const libraryRow = await storage.lookupUserLibraryRowByAnyId({
            userId,
            idOrContentId: selectorId,
        })
        const candidateId =
            libraryRow?.content_id ??
            (isUuidString(selectorId) ? selectorId : undefined)
        if (!candidateId) {
            return EMPTY_DELETE_RESULT
        }

        const entity = await storage.getStoredContentEntity({
            contentEntityId: candidateId,
        })

        if (entity && entity.type === 'selector' && entity.user_id === userId) {
            await storage.deleteSelectorByContentId(entity.id, {
                user_id: userId,
            })
            await this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
                {
                    deps: this.deps,
                    contentId: entity.id,
                },
            )
            return {
                deletedAnnotationContentIds: [],
                deletedSelectorContentIds: [entity.id],
                deletedPageContentIds: [],
            }
        }

        if (libraryRow) {
            await storage.deleteUserLibraryLinksForContentIds({
                userId,
                contentIds: [candidateId],
            })
            await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                {
                    deps: this.deps,
                    contentId: candidateId,
                },
            )
        }

        return EMPTY_DELETE_RESULT
    }

    private async deleteChatThread(
        rawThreadId: string,
        userId: string,
    ): Promise<DeleteContentEntityOutput> {
        const threadId =
            typeof rawThreadId === 'string' ? rawThreadId.trim() : ''
        if (!threadId) {
            throw new Error('threadId is required')
        }

        const storage = this.deps.storage.pageInteractions
        const libraryRow = await storage.lookupUserLibraryRowByAnyId({
            userId,
            idOrContentId: threadId,
        })
        const candidateId =
            libraryRow?.content_id ??
            (isUuidString(threadId) ? threadId : undefined)
        if (!candidateId) {
            return EMPTY_DELETE_RESULT
        }

        const entity = await storage.getStoredContentEntity({
            contentEntityId: candidateId,
        })

        if (
            entity &&
            entity.type === 'chatThread' &&
            entity.user_id === userId
        ) {
            const summarySelectorIds =
                await storage.getThreadSummarySelectorIds({
                    userId,
                    threadId: entity.id,
                })
            const contentIdsToDelete = [
                ...new Set([entity.id, ...summarySelectorIds]),
            ]

            await storage.deleteUserLibraryLinksForContentIds({
                userId,
                contentIds: contentIdsToDelete,
            })
            await storage.deleteRelationshipsForContentIds(contentIdsToDelete)
            if (summarySelectorIds.length > 0) {
                await storage.deleteUserOwnedContentEntityRows({
                    userId,
                    contentIds: summarySelectorIds,
                    type: 'selector',
                })
            }
            await storage.deleteUserOwnedContentEntityRows({
                userId,
                contentIds: [entity.id],
                type: 'chatThread',
            })

            await Promise.all(
                contentIdsToDelete.map((contentId) =>
                    this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
                        {
                            deps: this.deps,
                            contentId,
                        },
                    ),
                ),
            )

            return {
                deletedAnnotationContentIds: [],
                deletedSelectorContentIds: summarySelectorIds,
                deletedPageContentIds: [],
                deletedChatThreadContentIds: [entity.id],
            }
        }

        if (libraryRow && (!entity || entity.type === 'chatThread')) {
            await storage.deleteUserLibraryLinksForContentIds({
                userId,
                contentIds: [candidateId],
            })
            await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                {
                    deps: this.deps,
                    contentId: candidateId,
                },
            )
        }

        return EMPTY_DELETE_RESULT
    }
}
