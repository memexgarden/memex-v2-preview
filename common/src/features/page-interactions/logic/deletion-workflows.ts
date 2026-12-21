import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type DeletePageWorkflowResult = {
    pageContentId?: string
    deletedAnnotationContentIds: string[]
    deletedSelectorContentIds: string[]
    deletedPageContentIds: string[]
}

export interface PageInteractionsDeletionPersistence {
    resolveContentEntityIdForUser(params: {
        userId: string
        idOrContentId: string
    }): Promise<string | undefined>
    lookupUserLibraryRowByAnyId(params: {
        userId: string
        idOrContentId: string
    }): Promise<{ id: string; content_id: string } | null>
    getUserOwnedAnnotationIdsForPage(params: {
        pageContentId: string
        userId: string
    }): Promise<string[]>
    getUserOwnedSelectorIdsForDeletedAnnotations(params: {
        annotationContentIds: string[]
        userId: string
    }): Promise<string[]>
    deleteUserLibraryLinksForContentIds(params: {
        userId: string
        contentIds: string[]
    }): Promise<void>
    deleteRelationshipsForContentIds(contentIds: string[]): Promise<void>
    deleteUserOwnedContentEntityRows(params: {
        userId: string
        contentIds: string[]
        type: ContentEntity['type']
    }): Promise<void>
    deletePageContentAndLibraryLink(params: {
        pageContentId: string
        userId: string
    }): Promise<string[]>
    getUserOwnedSelectorIdsReferencedByAnnotation(params: {
        annotationContentId: string
        userId: string
    }): Promise<string[]>
    deleteRelationshipsBySourceId(contentId: string): Promise<void>
    deleteRelationshipsByTargetId(contentId: string): Promise<void>
    deleteUserLibraryEntry(params: {
        contentId: string
        userId: string
    }): Promise<void>
    getSelectorIdsWithNoNonAnchorReferences(
        selectorIds: string[],
    ): Promise<string[]>
}

export async function deleteAnnotationsForPageWorkflow(
    params: { pageId: string; userId: string },
    persistence: PageInteractionsDeletionPersistence,
): Promise<{ ids: string[] }> {
    const pageContentId = await persistence.resolveContentEntityIdForUser({
        userId: params.userId,
        idOrContentId: params.pageId,
    })
    if (!pageContentId) return { ids: [] }

    const annotationContentIds =
        await persistence.getUserOwnedAnnotationIdsForPage({
            pageContentId,
            userId: params.userId,
        })
    const selectorContentIds =
        await persistence.getUserOwnedSelectorIdsForDeletedAnnotations({
            annotationContentIds,
            userId: params.userId,
        })
    const deletedContentIds = [...annotationContentIds, ...selectorContentIds]
    await persistence.deleteUserLibraryLinksForContentIds({
        userId: params.userId,
        contentIds: deletedContentIds,
    })
    await persistence.deleteRelationshipsForContentIds(deletedContentIds)
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: annotationContentIds,
        type: 'annotation',
    })
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: selectorContentIds,
        type: 'selector',
    })
    return { ids: annotationContentIds }
}

export async function deletePageForUserWorkflow(
    params: { pageId: string; userId: string },
    persistence: PageInteractionsDeletionPersistence,
): Promise<DeletePageWorkflowResult> {
    const libraryRow = await persistence.lookupUserLibraryRowByAnyId({
        userId: params.userId,
        idOrContentId: params.pageId,
    })
    if (!libraryRow) {
        return {
            deletedAnnotationContentIds: [],
            deletedSelectorContentIds: [],
            deletedPageContentIds: [],
        }
    }

    const pageContentId = libraryRow.content_id
    const annotationContentIds =
        await persistence.getUserOwnedAnnotationIdsForPage({
            pageContentId,
            userId: params.userId,
        })
    const selectorContentIds =
        await persistence.getUserOwnedSelectorIdsForDeletedAnnotations({
            annotationContentIds,
            userId: params.userId,
        })

    await persistence.deleteUserLibraryLinksForContentIds({
        userId: params.userId,
        contentIds: [...annotationContentIds, ...selectorContentIds],
    })
    // The foreign keys delete relationships with their content rows. Keep the
    // annotation links until the selectors are gone so a repeat can find them.
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: selectorContentIds,
        type: 'selector',
    })
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: annotationContentIds,
        type: 'annotation',
    })
    const deletedPageContentIds =
        await persistence.deletePageContentAndLibraryLink({
            pageContentId,
            userId: params.userId,
        })

    return {
        pageContentId,
        deletedAnnotationContentIds: annotationContentIds,
        deletedSelectorContentIds: selectorContentIds,
        deletedPageContentIds,
    }
}

export async function deleteSelectorWorkflow(
    params: { selectorId: string; userId: string },
    persistence: PageInteractionsDeletionPersistence,
): Promise<void> {
    await persistence.deleteUserLibraryEntry({
        contentId: params.selectorId,
        userId: params.userId,
    })
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: [params.selectorId],
        type: 'selector',
    })
}

export async function deleteAnnotationWorkflow(
    params: { annotationContentId: string; userId: string },
    persistence: PageInteractionsDeletionPersistence,
): Promise<void> {
    const { annotationContentId } = params
    const selectorIds =
        await persistence.getUserOwnedSelectorIdsReferencedByAnnotation({
            annotationContentId,
            userId: params.userId,
        })
    await persistence.deleteRelationshipsBySourceId(annotationContentId)
    await persistence.deleteRelationshipsByTargetId(annotationContentId)
    await persistence.deleteUserLibraryEntry({
        contentId: annotationContentId,
        userId: params.userId,
    })
    await persistence.deleteUserOwnedContentEntityRows({
        userId: params.userId,
        contentIds: [annotationContentId],
        type: 'annotation',
    })

    const orphanedSelectorIds =
        await persistence.getSelectorIdsWithNoNonAnchorReferences(selectorIds)
    for (const selectorId of orphanedSelectorIds) {
        await deleteSelectorWorkflow(
            { selectorId, userId: params.userId },
            persistence,
        )
    }
}
