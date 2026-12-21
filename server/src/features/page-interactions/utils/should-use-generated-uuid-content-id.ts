import {
    isDeterministicUserOwnedContentType,
    isSharedContentType,
} from './save-content-entity-shared'

export function shouldUseGeneratedUuidContentId(type: string): boolean {
    return (
        type !== 'annotation' &&
        type !== 'pdf' &&
        type !== 'selector' &&
        !isSharedContentType(type) &&
        !isDeterministicUserOwnedContentType(type)
    )
}
