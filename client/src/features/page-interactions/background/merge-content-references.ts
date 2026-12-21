import type {
    ContentEntity,
    ContentReferences,
    ContentReferenceUserProfile,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { mergeContentEntityReferences } from '@app/common/features/page-interactions/types'

export function mergeContentReferences(
    references: ContentReferences[],
): ContentReferences {
    const contentEntitiesById = new Map<string, ContentEntity>()
    const tagEntitiesById = new Map<string, TagEntity>()
    const userProfilesById = new Map<string, ContentReferenceUserProfile>()
    const referencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    > = {}
    const relationshipCountsByContentEntityId: NonNullable<
        ContentReferences['relationshipCountsByContentEntityId']
    > = {}
    const rootReferenceIds = new Set<string>()

    for (const referenceSet of references) {
        for (const id of referenceSet.rootReferenceIds ?? []) {
            rootReferenceIds.add(id)
        }
        for (const entity of referenceSet.contentEntities) {
            contentEntitiesById.set(entity.id, entity)
        }
        for (const tag of referenceSet.tagEntities) {
            tagEntitiesById.set(tag.id, tag)
        }
        for (const profile of referenceSet.userProfiles ?? []) {
            userProfilesById.set(profile.userId, profile)
        }
        for (const [contentEntityId, contentReferences] of Object.entries(
            referenceSet.referencesByContentEntityId ?? {},
        )) {
            const existing = referencesByContentEntityId[contentEntityId]
            referencesByContentEntityId[contentEntityId] = {
                contentEntityIds: mergeContentEntityReferences(
                    existing?.contentEntityIds,
                    contentReferences.contentEntityIds,
                ),
                tagIds: [
                    ...new Set([
                        ...(existing?.tagIds ?? []),
                        ...contentReferences.tagIds,
                    ]),
                ],
            }
        }
        for (const [contentEntityId, relationshipCounts] of Object.entries(
            referenceSet.relationshipCountsByContentEntityId ?? {},
        )) {
            const existing =
                relationshipCountsByContentEntityId[contentEntityId]
            relationshipCountsByContentEntityId[contentEntityId] = {
                replyCount:
                    (existing?.replyCount ?? 0) + relationshipCounts.replyCount,
                quoteCount:
                    (existing?.quoteCount ?? 0) + relationshipCounts.quoteCount,
            }
        }
    }

    return {
        contentEntities: [...contentEntitiesById.values()],
        tagEntities: [...tagEntitiesById.values()],
        userProfiles: [...userProfilesById.values()],
        ...(rootReferenceIds.size > 0
            ? { rootReferenceIds: [...rootReferenceIds] }
            : {}),
        ...(Object.keys(referencesByContentEntityId).length > 0
            ? { referencesByContentEntityId }
            : {}),
        ...(Object.keys(relationshipCountsByContentEntityId).length > 0
            ? { relationshipCountsByContentEntityId }
            : {}),
    }
}
