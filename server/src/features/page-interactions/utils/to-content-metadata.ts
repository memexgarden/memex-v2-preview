import {
    normalizeContentEntityOriginDateFields,
    type ContentEntity,
} from './save-content-entity-shared'

export function toContentMetadata(
    entity: Partial<ContentEntity>,
): Record<string, unknown> {
    const metadata = { ...(entity as Record<string, unknown>) }
    delete metadata.id
    delete metadata.type
    delete metadata.external_id
    delete metadata.user_id
    delete metadata.created_at
    delete metadata.updated_at
    delete metadata.tag_ids
    delete metadata.reference_content_ids
    delete metadata.contentEntityId
    delete metadata.target_id
    delete metadata.full_text

    return normalizeContentEntityOriginDateFields(
        Object.fromEntries(
            Object.entries(metadata).filter(([, value]) => value !== undefined),
        ),
    )
}
