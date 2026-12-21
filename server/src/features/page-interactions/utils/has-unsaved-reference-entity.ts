import { type SaveContentUnsavedReference } from './save-content-entity-shared'

export function hasUnsavedReferenceEntity(
    reference: SaveContentUnsavedReference,
): reference is SaveContentUnsavedReference & {
    entity: NonNullable<SaveContentUnsavedReference['entity']>
} {
    return reference.entity != null
}
