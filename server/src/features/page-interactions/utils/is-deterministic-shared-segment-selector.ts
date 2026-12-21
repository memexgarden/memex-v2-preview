import {
    isVideoTranscriptSelectorEntity,
    type ContentEntity,
    type DeterministicSharedSegmentSelector,
    type SelectorEntity,
} from './save-content-entity-shared'

export function isDeterministicSharedSegmentSelector(
    value: Partial<ContentEntity>,
): value is DeterministicSharedSegmentSelector {
    const selector = value as Partial<SelectorEntity>
    const hasCommonFields =
        selector.type === 'selector' &&
        typeof selector.external_id === 'string' &&
        selector.external_id.trim().length > 0

    if (!hasCommonFields) {
        return false
    }

    if (isVideoTranscriptSelectorEntity(selector)) {
        return (
            Number.isInteger(selector.index) &&
            (selector.index as number) >= 0 &&
            typeof selector.start_time === 'number' &&
            Number.isFinite(selector.start_time) &&
            typeof selector.text === 'string' &&
            selector.text.trim().length > 0
        )
    }

    if (selector.selector_type === 'text_chunk') {
        return (
            Number.isInteger(selector.position) &&
            (selector.position as number) >= 0 &&
            typeof selector.quote === 'string' &&
            selector.quote.trim().length > 0
        )
    }

    return false
}
