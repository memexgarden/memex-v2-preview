import { ActionInputError } from './action-input-error'
import type { FunctionHandlerDeps } from '../../../functions/types'

export async function ensureTagOnContents(params: {
    contentIds: string[]
    tagName: string
    deps: FunctionHandlerDeps
}) {
    const { deps, tagName } = params
    const contentIds = [...new Set(params.contentIds.filter(Boolean))]
    const { userId } = deps
    if (!userId) {
        throw new Error('Authentication required')
    }
    if (!contentIds.length) {
        throw new ActionInputError('At least one content ID is required')
    }

    const contents =
        await deps.storage.pageInteractions.getContentEntitiesByIds(
            contentIds,
            { user_id: userId },
        )
    const foundContentIds = new Set(contents.map((content) => content.id))
    const missingContentIds = contentIds.filter(
        (contentId) => !foundContentIds.has(contentId),
    )
    if (missingContentIds.length) {
        throw new ActionInputError(
            `Content entities not found: ${missingContentIds.join(', ')}`,
        )
    }

    const existingTags =
        await deps.storage.pageInteractions.findOrdinaryTagsByNames(userId, [
            tagName,
        ])
    const tagExisted = existingTags.size > 0

    const [tag] =
        await deps.pageInteractionsRuntimeWorkflow.resolveRequestedSaveTags({
            userId,
            payload: { tags: [tagName] },
        })
    if (!tag) {
        throw new ActionInputError('Tag name is required')
    }

    const alreadyAttachedContentIds = contents
        .filter((content) => content.tag_ids?.includes(tag.id))
        .map((content) => content.id)
    const alreadyAttachedContentIdSet = new Set(alreadyAttachedContentIds)
    const newlyAttachedContentIds = contentIds.filter(
        (contentId) => !alreadyAttachedContentIdSet.has(contentId),
    )

    const taggedContents = await Promise.all(
        contentIds.map((contentId) =>
            deps.storage.pageInteractions.addTagToContentEntity(
                contentId,
                tag.id,
                { user_id: userId },
            ),
        ),
    )
    const missingVerification = taggedContents
        .filter((content) => !content?.tag_ids?.includes(tag.id))
        .map((content) => content?.id)
        .filter((contentId): contentId is string => Boolean(contentId))
    if (missingVerification.length) {
        throw new Error(
            `Tag ${tag.id} was not attached to content entities: ${missingVerification.join(', ')}`,
        )
    }

    const tagCreated = !tagExisted
    const changed = tagCreated || newlyAttachedContentIds.length > 0
    const outcome = tagCreated
        ? 'created_and_attached'
        : newlyAttachedContentIds.length > 0
          ? 'attached_existing_tag'
          : 'already_satisfied'

    return {
        operation: 'ensure_flat_tag_membership' as const,
        status: 'completed' as const,
        outcome,
        changed,
        contentIds,
        tag: {
            id: tag.id,
            name: tag.name,
            created: tagCreated,
            kind: 'ordinary_flat_tag' as const,
        },
        membership: {
            newlyAttachedContentIds,
            alreadyAttachedContentIds,
        },
        verifiedPostcondition: {
            type: 'flat_tag_attached_to_all' as const,
            verified: true,
            hierarchyChanged: false,
        },
        verification: {
            tagAttached: true,
            tagIdsByContentId: Object.fromEntries(
                taggedContents.map((content) => [
                    content!.id,
                    content!.tag_ids ?? [],
                ]),
            ),
        },
        steps: ['resolved_tag', 'attached_tag', 'verified_tag_membership'],
    }
}
