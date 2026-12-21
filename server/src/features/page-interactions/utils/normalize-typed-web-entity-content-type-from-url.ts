import {
    URL_INFERRED_TYPED_WEB_CONTENT_TYPES,
    detectContentType,
    getContentIdForUrl,
    type ContentEntity,
} from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function normalizeTypedWebEntityContentTypeFromUrl(
    entity: Partial<ContentEntity>,
): Partial<ContentEntity> {
    if (!isNonEmptyString(entity.url)) {
        return entity
    }

    const inferredType = detectContentType(entity.url)
    const isLegacyLinkedInCompanyClassification =
        inferredType === 'linkedinCompany' &&
        (entity.type === 'linkedin' || entity.type === 'linkedinProfile')
    if (
        (entity.type !== 'web' && !isLegacyLinkedInCompanyClassification) ||
        inferredType === 'web' ||
        !URL_INFERRED_TYPED_WEB_CONTENT_TYPES.has(inferredType)
    ) {
        return entity
    }

    const portableEntity = { ...(entity as Record<string, unknown>) }
    if (inferredType !== 'claude' && inferredType !== 'substack') {
        delete portableEntity.full_text
        delete portableEntity.html
        delete portableEntity.normalized_url
    }
    delete portableEntity.isPaywalled
    delete portableEntity.public_web_detection_evidence
    delete portableEntity.public_web_scope

    return {
        ...portableEntity,
        type: inferredType,
        external_id: getContentIdForUrl(entity.url),
        ...(inferredType === 'linkedinCompany'
            ? { canonical_url: getContentIdForUrl(entity.url) }
            : {}),
    } as Partial<ContentEntity>
}
