import type { ContentType } from '@app/common/features/page-interactions/types'
import type { PublicWebScope } from '@app/common/features/page-interactions/public-web-detection'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    isDeterministicUserOwnedContentType,
    isSharedContentType,
    mapPublicWebContentIdDeterministic,
    mapSharedContentIdDeterministic,
    mapUserOwnedContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
export async function generateDeterministicCurrentPageIds(
    userId: string | undefined,
    params: {
        contentType: ContentType
        externalId: string
        publicWebScope?: PublicWebScope
    },
): Promise<{
    contentId: string
}> {
    const { contentType, externalId, publicWebScope } = params

    let contentId = generateUUID()
    if (contentType === 'web' && publicWebScope === 'shared-public-web') {
        contentId = await mapPublicWebContentIdDeterministic({
            externalId,
        })
    } else if (isSharedContentType(contentType)) {
        contentId = await mapSharedContentIdDeterministic({
            type: contentType,
            externalId,
        })
    } else if (isDeterministicUserOwnedContentType(contentType)) {
        if (!userId) {
            throw new Error('User ID is required')
        }

        contentId = await mapUserOwnedContentIdDeterministic({
            userId,
            type: contentType,
            externalId,
        })
    }

    return {
        contentId,
    }
}
