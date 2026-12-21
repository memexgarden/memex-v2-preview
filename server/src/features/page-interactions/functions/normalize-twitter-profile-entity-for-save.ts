import type {
    ContentEntity,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import { getContentIdForUrl } from '~/utils/page-interactions'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

export function normalizeTwitterProfileEntityForSave(
    entity: Partial<ContentEntity>,
): Partial<ContentEntity> {
    if (entity.type !== 'twitterProfile') {
        return entity
    }

    const twitterProfile = entity as Partial<TwitterProfileContentEntity>
    const externalId = normalizeTwitterHandle(
        entity.external_id ??
            twitterProfile.author_handle ??
            (isNonEmptyString(entity.url)
                ? getContentIdForUrl(entity.url)
                : undefined) ??
            (isNonEmptyString(entity.id) && !isUuidString(entity.id)
                ? entity.id
                : undefined),
    )

    if (!externalId) {
        return entity
    }

    const normalizedEntity = {
        ...entity,
        external_id: externalId,
    } as Partial<ContentEntity>

    if (
        isNonEmptyString(normalizedEntity.id) &&
        !isUuidString(normalizedEntity.id)
    ) {
        delete normalizedEntity.id
    }

    return normalizedEntity
}
