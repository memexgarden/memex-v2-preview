import { type SaveContentUnsavedReference } from './save-content-entity-shared'

import { hasUnsavedReferenceEntity } from './has-unsaved-reference-entity'

export function getNonSelectorUnsavedReferences(params: {
    unsavedReferences?: SaveContentUnsavedReference[]
}): Array<
    SaveContentUnsavedReference & {
        entity: NonNullable<SaveContentUnsavedReference['entity']>
    }
> {
    return (params.unsavedReferences ?? []).filter(
        (
            reference,
        ): reference is SaveContentUnsavedReference & {
            entity: NonNullable<SaveContentUnsavedReference['entity']>
        } =>
            hasUnsavedReferenceEntity(reference) &&
            reference.entity.type !== 'selector',
    )
}
