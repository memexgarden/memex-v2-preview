import { type SaveContentInputInternal } from './save-content-entity-shared'

export function assertNoNestedUnsavedReferences(
    payload: SaveContentInputInternal,
): void {
    if (
        Object.prototype.hasOwnProperty.call(
            payload.data as Record<string, unknown>,
            'unsavedReferences',
        )
    ) {
        throw new Error(
            'save-content-entity unsavedReferences must be provided at the top level, not inside data',
        )
    }
}
