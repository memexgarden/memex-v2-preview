import type { OptionsContextType } from '@/options-script/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    SharedLinkUrlMode,
    SharedLinkUrlTarget,
} from '@app/common/features/sharing/shared-link-url'

function getContentReferenceIds(entity: ContentEntity): string[] {
    if (!('reference_content_ids' in entity)) {
        return []
    }
    return Array.from(
        new Set(
            (entity.reference_content_ids ?? [])
                .map((id: string) => id.trim())
                .filter((id) => id.length > 0),
        ),
    )
}
function isConcreteReaderContent(entity: ContentEntity): boolean {
    return entity.type !== 'annotation' && entity.type !== 'chatThread'
}
export type ReadRouteResolution =
    | {
          kind: 'reader'
          contentId?: string
          url?: string
          selectorId?: string
          mode: SharedLinkUrlMode
          inviteToken?: string
          publicNoteId?: string
          sharedResourceId?: string
      }
    | {
          kind: 'ask'
          threadContentEntityId: string
      }
async function resolveReaderRouteContentId(params: {
    pageInteractions: OptionsContextType['bgModules']['pageInteractions']
    search: OptionsContextType['bgModules']['search']
    target: Extract<
        SharedLinkUrlTarget,
        {
            kind: 'content'
        }
    >
}): Promise<{
    contentId: string
    sharedResourceId?: string
}> {
    const routeId = params.target.contentId
    if (!params.target.inviteToken && !params.target.sharedResourceId) {
        const ownedContentId =
            await params.pageInteractions.getCurrentUserContentIdForLibraryEntryId(
                {
                    libraryEntryId: routeId,
                },
            )
        if (ownedContentId) {
            return { contentId: ownedContentId }
        }
        const [ownedEntity] = await params.pageInteractions.getContentEntities({
            contentIds: [routeId],
        })
        if (ownedEntity) {
            return { contentId: ownedEntity.id }
        }
    }
    const resource = await params.search.getSharedResource(
        params.target.inviteToken
            ? { token: params.target.inviteToken }
            : params.target.sharedResourceId
              ? { sharedResourceId: params.target.sharedResourceId }
              : { libraryEntryId: routeId },
    )
    if (
        resource.resourceType !== 'library_entry' ||
        resource.contentType === 'chatThread'
    ) {
        throw new Error('Reader route does not reference shared content')
    }
    if (
        routeId !== resource.libraryEntryId &&
        routeId !== resource.ownerLibraryEntryId &&
        routeId !== resource.contentId
    ) {
        throw new Error('Reader route does not match the shared library entry')
    }
    return {
        contentId: resource.contentId,
        sharedResourceId: resource.sharedResourceId,
    }
}
export async function resolveReadRouteTarget(params: {
    pageInteractions: OptionsContextType['bgModules']['pageInteractions']
    search: OptionsContextType['bgModules']['search']
    target: Extract<
        SharedLinkUrlTarget,
        {
            kind: 'content' | 'externalUrl'
        }
    >
}): Promise<ReadRouteResolution> {
    if (params.target.kind === 'externalUrl') {
        return {
            kind: 'reader',
            url: params.target.url,
            mode: params.target.mode,
            inviteToken: params.target.inviteToken,
        }
    }
    const resolvedRoute = await resolveReaderRouteContentId({
        pageInteractions: params.pageInteractions,
        search: params.search,
        target: params.target,
    })
    const contentId = resolvedRoute.contentId
    let [entity] = await params.pageInteractions
        .getContentEntities({
            contentIds: [contentId],
            publicToken: params.target.inviteToken,
            sharedResourceId: resolvedRoute.sharedResourceId,
        })
        .catch(() => [])
    let publicNoteId: string | undefined
    let sharedResourceId = resolvedRoute.sharedResourceId
    if (!entity && !params.target.inviteToken) {
        const [publicNote] = await params.pageInteractions
            .getContentEntities({
                contentIds: [contentId],
                publicNoteId: contentId,
            })
            .catch(() => [])
        if (publicNote) {
            entity = publicNote
            publicNoteId = contentId
        }
    }
    if (!entity && !params.target.inviteToken) {
        const { sources } = await params.search.listSharedNoteSourcesForContent(
            {
                contentId,
            },
        )
        const sharedSource = sources
            .filter(
                (source) =>
                    source.resourceType === 'library_entry' &&
                    source.resourceId === contentId,
            )
            .sort(
                (left, right) =>
                    Date.parse(right.currentUserGrantCreatedAt) -
                    Date.parse(left.currentUserGrantCreatedAt),
            )[0]
        if (sharedSource) {
            sharedResourceId = sharedSource.sharedResourceId
            const [sharedEntity] =
                await params.pageInteractions.getContentEntities({
                    contentIds: [contentId],
                    sharedResourceId,
                })
            entity = sharedEntity
        }
    }
    if (!entity) {
        return {
            kind: 'reader',
            contentId,
            mode: params.target.mode,
            inviteToken: params.target.inviteToken,
            publicNoteId,
        }
    }
    if (entity.type === 'chatThread') {
        const referenceIds = getContentReferenceIds(entity)
        if (referenceIds.length !== 1) {
            return {
                kind: 'ask',
                threadContentEntityId: entity.id,
            }
        }
        return {
            kind: 'reader',
            contentId: referenceIds[0],
            mode: 'ask',
            inviteToken: params.target.inviteToken,
            publicNoteId,
            sharedResourceId,
        }
    }
    if (entity.type !== 'annotation') {
        return {
            kind: 'reader',
            contentId: entity.id,
            mode: params.target.mode,
            inviteToken: params.target.inviteToken,
            publicNoteId,
            sharedResourceId,
        }
    }
    const { contentEntities: referenceEntities } = await params.pageInteractions
        .getReferencedContentForContentId({
            contentId: entity.id,
            publicNoteId,
            publicToken: params.target.inviteToken,
            sharedResourceId,
        })
        .catch(() => ({ contentEntities: [] }))
    const selector = referenceEntities.find(
        (candidate) => candidate.type === 'selector',
    )
    if (selector?.type === 'selector') {
        return {
            kind: 'reader',
            contentId: selector.target_id,
            selectorId: selector.id,
            mode: params.target.mode,
            inviteToken: params.target.inviteToken,
            publicNoteId,
            sharedResourceId,
        }
    }
    const targetEntity = referenceEntities.find(isConcreteReaderContent)
    return {
        kind: 'reader',
        contentId: targetEntity?.id ?? entity.id,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
        publicNoteId,
        sharedResourceId,
    }
}
