import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/constants'
import type { TagEntity } from '@app/common/features/page-interactions/types'

type TwitterSaveType = 'like' | 'retweet' | 'bookmark'

export const resolveTwitterSaveType = (
    tagIds: string[] | undefined,
    tagEntities: Record<string, TagEntity | undefined>,
): TwitterSaveType | undefined => {
    if (!tagIds?.length) {
        return undefined
    }

    const specialTagTypes = new Set<TwitterSaveType>()
    for (const tagId of tagIds) {
        const tagType = getSpecialTagTypeFromTag(tagEntities[tagId])
        if (
            tagType === 'like' ||
            tagType === 'retweet' ||
            tagType === 'bookmark'
        ) {
            specialTagTypes.add(tagType)
        }
    }

    if (specialTagTypes.has('like')) {
        return 'like'
    }
    if (specialTagTypes.has('retweet')) {
        return 'retweet'
    }
    if (specialTagTypes.has('bookmark')) {
        return 'bookmark'
    }
    return undefined
}
