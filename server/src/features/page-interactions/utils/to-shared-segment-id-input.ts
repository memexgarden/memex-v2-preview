import {
    type DeterministicSelectorIdentityInput,
    type DeterministicSharedSegmentSelector,
} from './save-content-entity-shared'

export function toSharedSegmentIdInput(
    selector: DeterministicSharedSegmentSelector,
): DeterministicSelectorIdentityInput {
    const externalId = selector.external_id?.trim()
    if (!externalId) {
        throw new Error(
            'Selector external_id is required for deterministic IDs',
        )
    }
    if (selector.selector_type === 'text_chunk') {
        return {
            externalId,
            fieldKey: 'pageChunk',
            index: selector.index ?? selector.position,
            text: selector.quote,
        }
    }

    return {
        externalId,
        fieldKey: 'transcriptSegment',
        index: selector.index as number,
        text: selector.text,
    }
}
