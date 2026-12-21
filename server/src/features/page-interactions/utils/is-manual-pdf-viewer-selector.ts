import {
    type ContentEntity,
    type SelectorEntity,
} from './save-content-entity-shared'

export function isManualPdfViewerSelector(
    entity: Partial<ContentEntity>,
): entity is Partial<SelectorEntity> & { target_id: string } {
    if (entity.type !== 'selector') {
        return false
    }

    const selector = entity as Partial<SelectorEntity>
    return (
        typeof selector.target_id === 'string' &&
        selector.target_id.trim().length > 0 &&
        (selector.selector_type === 'text_selector' ||
            selector.selector_type === 'image' ||
            selector.selector_type === 'drawing')
    )
}
